import { Injectable } from '@angular/core';
import { AppService, SplitTabComponent, ConfigService } from 'tabby-core';
import { z } from 'zod';
import { BehaviorSubject } from 'rxjs';
import { BaseToolCategory } from './base-tool-category';
import { McpLoggerService } from '../services/mcpLogger.service';
import { DialogService } from '../services/dialog.service';
import { McpTool, SFTPFileInfo } from '../types/types';
import { TerminalToolCategory } from './terminal';
import { ActivityClient, McpActivityService } from '../services/mcpActivity.service';
import { McpTabAccessService } from '../services/tabAccess.service';
import { clientDisplayName } from '../utils/clientIdentity';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';

// Try to import tabby-ssh (optional dependency)
let SSHTabComponent: any;
let sftpAvailable = false;

try {
    const sshModule = require('tabby-ssh');
    SSHTabComponent = sshModule.SSHTabComponent;
    sftpAvailable = true;
} catch {
    // tabby-ssh not installed, SFTP features will be disabled
}

/**
 * Transfer task status
 */
interface TransferTask {
    id: string;
    type: 'upload' | 'download';
    localPath: string;
    remotePath: string;
    sessionId: string;
    connectionName: string;    // SSH connection title for display
    status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
    progress: number;          // 0-100
    bytesTransferred: number;
    totalBytes: number;
    startTime: number;
    endTime?: number;
    error?: string;
    speed?: number;            // bytes/sec
    cancelRequested: boolean;
    cancelCallback?: () => void;
}

/**
 * SFTP Tools Category - File transfer operations for SSH sessions
 * Uses Tabby's real SFTP API: SSHSession.openSFTP() -> SFTPSession
 * 
 * PARAMETER NAMING CONVENTION:
 * - path: Remote path for single operations
 * - localPath/remotePath: For upload/download
 * - sourcePath/destPath: For rename/move
 * 
 * TRANSFER MODES:
 * - sync=true (default): Wait for completion
 * - sync=false: Return immediately with transferId, use sftp_get_transfer_status
 */
@Injectable({ providedIn: 'root' })
export class SFTPToolCategory extends BaseToolCategory {
    name = 'sftp';

    // Cache SFTP sessions with TTL and SSH session reference
    // Key: sshSession object (using Map because we need to iterate for cleanup)
    // Value: { sftpSession, createdAt } - createdAt for TTL expiration
    private sftpSessionCache = new Map<any, { sftpSession: any; createdAt: number }>();
    private readonly SFTP_SESSION_TTL_MS = 5 * 60 * 1000; // 5 minutes TTL
    // Note: Session IDs are now managed by TerminalToolCategory for consistency

    // Transfer task queue
    private transferTasks = new Map<string, TransferTask>();
    private _transferTasksSubject = new BehaviorSubject<TransferTask[]>([]);
    public readonly transferTasks$ = this._transferTasksSubject.asObservable();
    private maxTransferHistory = 100;
    private readonly TRANSFER_POLL_MS = 500;
    private readonly TRANSFER_STALL_MS = 2 * 60 * 1000;

    constructor(
        private app: AppService,
        private config: ConfigService,
        logger: McpLoggerService,
        private terminalTools: TerminalToolCategory,
        private dialogService: DialogService,
        private access: McpTabAccessService
    ) {
        super(logger);
        if (sftpAvailable) {
            this.initializeTools();
            this.logger.info('SFTP tools initialized (using Tabby SFTPSession API with shared session registry)');
        } else {
            this.logger.warn('SFTP tools not available (tabby-ssh not installed)');
        }
    }

    /**
     * Pair programming gate for state-changing/sensitive SFTP operations (Issue #9).
     * Returns true when the operation may proceed.
     */
    private async confirmSftpOperation(operation: string, connectionName: string, detail: string, context: any): Promise<boolean> {
        const pairMode = this.config.store.mcp?.pairProgrammingMode;
        if (!pairMode?.enabled || !pairMode?.showConfirmationDialog || pairMode?.confirmFileOperations === false) {
            return true;
        }
        return this.dialogService.showOperationConfirmation(operation, `${clientDisplayName(McpActivityService.clientOf(context))} · ${connectionName}`, detail);
    }

    /** Standard rejection response when the user denies an SFTP operation */
    private rejectedResponse(operation: string): any {
        return {
            content: [{
                type: 'text', text: JSON.stringify({
                    success: false,
                    error: `${operation} rejected by user`
                })
            }]
        };
    }

    public isAvailable(): boolean {
        return sftpAvailable;
    }

    private initializeTools(): void {
        // Basic SFTP operations
        this.registerTool(this.createListFilesTool());
        this.registerTool(this.createReadFileTool());
        this.registerTool(this.createWriteFileTool());
        this.registerTool(this.createMkdirTool());
        this.registerTool(this.createDeleteTool());
        this.registerTool(this.createRenameTool());
        this.registerTool(this.createStatTool());

        // File transfer operations
        this.registerTool(this.createUploadTool());
        this.registerTool(this.createDownloadTool());
        this.registerTool(this.createGetTransferStatusTool());
        this.registerTool(this.createListTransfersTool());
        this.registerTool(this.createCancelTransferTool());
    }

    private generateTransferId(): string {
        return `transfer_${randomUUID()}`;
    }

    private isTransferCancelled(task: TransferTask): boolean {
        return task.cancelRequested || task.status === 'cancelled';
    }

    /** Emit current transfer state to UI subscribers */
    private emitTransferUpdate(): void {
        this._transferTasksSubject.next(Array.from(this.transferTasks.values()));
    }

    private cleanupOldTransfers(): void {
        const tasks = Array.from(this.transferTasks.values());
        const completed = tasks.filter(t => t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled');
        if (completed.length > this.maxTransferHistory) {
            completed.sort((a, b) => (a.endTime || 0) - (b.endTime || 0));
            const toRemove = completed.slice(0, completed.length - this.maxTransferHistory);
            toRemove.forEach(t => this.transferTasks.delete(t.id));
            this.emitTransferUpdate();
        }
    }

    /**
     * Wait for a transfer. Tabby's promise decides; it settles after the last step on the server.
     *
     * The promise may not always settle even though the work is done. So once all data has passed,
     * `verify` looks for proof of completion. "All data has passed" alone proves nothing: Tabby still
     * closes an upload and renames it into place, which can take long or be refused.
     *
     * Also ends the wait when the transfer is cancelled, the SSH connection is lost, or nothing
     * has happened for TRANSFER_STALL_MS after the last data.
     */
    private async waitForTransferComplete<T>(
        sftpPromise: Promise<T>,
        transfer: StreamFileUpload | StreamFileDownload,
        sshSession: { open: boolean } | undefined,
        verify: () => Promise<TransferCheck>
    ): Promise<T | 'confirmed'> {
        let pollTimer: ReturnType<typeof setTimeout> | undefined;
        let stopped = false;

        const watch = new Promise<'confirmed'>((resolve, reject) => {
            let checking = false;
            let lastChange = 0;
            let lastProgress: number | undefined;
            const poll = () => {
                if (stopped) {
                    return;
                }
                if (sshSession && sshSession.open === false) {
                    this.logger.warn('[SFTP] SSH session disconnected during transfer');
                    reject(new Error('SSH connection lost during transfer'));
                    return;
                }
                if (transfer.isCancelled()) {
                    reject(new Error('Transfer cancelled'));
                    return;
                }
                if (transfer.isComplete()) {
                    lastChange ||= Date.now();
                    if (Date.now() - lastChange > this.TRANSFER_STALL_MS) {
                        reject(new Error(`All data was sent or received, but the end of the transfer was not confirmed within ${this.TRANSFER_STALL_MS / 1000} s. Check the file before using it.`));
                        return;
                    }
                    if (!checking) {
                        checking = true;
                        verify().then(({ done, progress }) => {
                            if (done && !stopped && !transfer.isCancelled()) {
                                resolve('confirmed');
                            } else if (progress !== lastProgress) {
                                lastProgress = progress;
                                lastChange = Date.now();
                            }
                        }, error => {
                            this.logger.debug(`[SFTP] Could not check the transfer: ${error?.message || error}`);
                        }).finally(() => { checking = false; });
                    }
                }
                pollTimer = setTimeout(poll, this.TRANSFER_POLL_MS);
            };
            pollTimer = setTimeout(poll, this.TRANSFER_POLL_MS);
        });

        try {
            return await Promise.race([sftpPromise, watch]);
        } finally {
            stopped = true;
            if (pollTimer) {
                clearTimeout(pollTimer);
            }
        }
    }

    /**
     * Has an upload arrived? Tabby writes to "<path>.tabby-upload" and renames that when it is complete,
     * so the file counts only when the temporary one is gone and the size is right.
     */
    private async checkUpload(sftp: any, remotePath: string, bytes: number): Promise<TransferCheck> {
        const sizeOf = async (file: string): Promise<number | undefined> => {
            try {
                return (await sftp.stat(file)).size;
            } catch (error: any) {
                if (error?.code === 'ENOENT' || /no ?such ?file/i.test(String(error?.message || error))) {
                    return undefined;
                }
                throw error;    // not an answer to whether the file exists
            }
        };
        const pending = await sizeOf(`${remotePath}.tabby-upload`);
        if (pending !== undefined) {
            return { done: false, progress: pending };
        }
        return { done: await sizeOf(remotePath) === bytes };
    }

    // ============== Public methods for UI ==============

    /** Get current snapshot of all transfers */
    public getTransfers(): TransferTask[] {
        return Array.from(this.transferTasks.values());
    }

    /** Cancel a transfer by ID (for UI button) */
    public cancelTransferById(transferId: string): boolean {
        const task = this.transferTasks.get(transferId);
        if (task && (task.status === 'pending' || task.status === 'running')) {
            task.cancelRequested = true;
            task.status = 'cancelled';
            task.endTime = Date.now();

            if (task.cancelCallback) {
                try {
                    task.cancelCallback();
                    this.logger.info(`Called cancel callback for task ${transferId}`);
                } catch (e) {
                    this.logger.error(`Error calling cancel callback for ${transferId}:`, e);
                }
            }

            // waitForTransferComplete polls isCancelled() and rejects the MCP
            // tool promise within one poll interval (500ms)
            this.emitTransferUpdate();
            this.logger.info(`Transfer ${transferId} cancelled by user`);
            return true;
        }
        return false;
    }

    /** Clear all completed/failed/cancelled transfers from history */
    public clearCompletedTransfers(): void {
        const toRemove: string[] = [];
        this.transferTasks.forEach((task, id) => {
            if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
                toRemove.push(id);
            }
        });
        toRemove.forEach(id => this.transferTasks.delete(id));
        this.emitTransferUpdate();
        this.logger.info(`Cleared ${toRemove.length} completed transfers`);
    }

    /**
     * Get session ID for a tab - delegates to TerminalToolCategory
     * This ensures SFTP uses the same session IDs as terminal tools
     */
    private getOrCreateSessionId(tab: any): string {
        // Delegate to terminal tools to ensure consistent session IDs
        // TerminalToolCategory.getOrCreateSessionId expects BaseTerminalTabComponent
        // SSHTabComponent extends BaseTerminalTabComponent, so this works
        return this.terminalTools.getOrCreateSessionId(tab);
    }

    private findAllSSHTabs(): any[] {
        if (!sftpAvailable) return [];

        const sshTabs: any[] = [];
        for (const tab of this.app.tabs) {
            if (tab instanceof SSHTabComponent) {
                sshTabs.push(tab);
            } else if (tab instanceof SplitTabComponent) {
                const splitTab = tab as SplitTabComponent;
                for (const childTab of splitTab.getAllTabs()) {
                    if (childTab instanceof SSHTabComponent) {
                        sshTabs.push(childTab);
                    }
                }
            }
        }
        return sshTabs;
    }

    /** Throws TabAccessError when only terminals the user keeps from AI clients match. */
    private findSSHSession(locator: { sessionId?: string; tabIndex?: number; title?: string; profileName?: string }, client: ActivityClient): { tab: any; sessionId: string } | null {
        const all = this.findAllSSHTabs();
        const active = this.activePane();
        if (!locator.sessionId && locator.tabIndex === undefined && !locator.title && !locator.profileName && all.includes(active)) {
            // Never pick another server because the active one is off limits
            this.access.assertAccess(active, client);
        }
        const found = this.matchSSHSession(all.filter(tab => this.access.canAccess(tab, client)), locator)
            ?? this.matchSSHSession(all, locator);
        if (found) {
            this.access.assertAccess(found.tab, client);
        }
        return found;
    }

    private activePane(): any {
        const tab = this.app.activeTab;
        return tab instanceof SplitTabComponent ? tab.getFocusedTab() : tab;
    }

    private matchSSHSession(sshTabs: any[], locator: { sessionId?: string; tabIndex?: number; title?: string; profileName?: string }): { tab: any; sessionId: string } | null {
        if (!sftpAvailable) return null;

        this.logger.debug(`[findSSHSession] Found ${sshTabs.length} SSH tabs, locator: ${JSON.stringify(locator)}`);

        // CASE 1: No locator provided - the active SSH terminal, otherwise the first one
        if (!locator.sessionId && locator.tabIndex === undefined && !locator.title && !locator.profileName) {
            if (sshTabs.length > 0) {
                const tab = sshTabs.find(candidate => candidate === this.activePane()) ?? sshTabs[0];
                const sessionId = this.getOrCreateSessionId(tab);
                this.logger.info(`[findSSHSession] No locator provided, using ${tab.title}. sessionId=${sessionId}`);
                return { tab, sessionId };
            }
            this.logger.warn('[findSSHSession] No SSH tabs available');
            return null;
        }

        // CASE 2: sessionId provided - MUST find exact match, NO FALLBACK
        if (locator.sessionId) {
            this.logger.debug(`[findSSHSession] Searching by sessionId: ${locator.sessionId}`);
            for (const tab of sshTabs) {
                const tabSessionId = this.getOrCreateSessionId(tab);
                this.logger.debug(`[findSSHSession] Checking tab: sessionId=${tabSessionId}, title=${tab.title}`);
                if (tabSessionId === locator.sessionId) {
                    this.logger.info(`[findSSHSession] Found exact sessionId match: ${locator.sessionId}`);
                    return { tab, sessionId: locator.sessionId };
                }
            }
            // CRITICAL: Do NOT fallback! Return null if sessionId doesn't match.
            this.logger.warn(`[findSSHSession] sessionId ${locator.sessionId} NOT FOUND among ${sshTabs.length} SSH tabs. Returning null.`);
            return null;
        }

        // CASE 3: tabIndex provided
        if (locator.tabIndex !== undefined) {
            const allTabs = this.app.tabs;
            if (locator.tabIndex >= 0 && locator.tabIndex < allTabs.length) {
                const tab = allTabs[locator.tabIndex];
                if (tab instanceof SSHTabComponent) {
                    const sessionId = this.getOrCreateSessionId(tab);
                    this.logger.info(`[findSSHSession] Found by tabIndex: ${locator.tabIndex}, sessionId=${sessionId}`);
                    return { tab, sessionId };
                } else if (tab instanceof SplitTabComponent) {
                    const splitTab = tab as SplitTabComponent;
                    const focusedTab = splitTab.getFocusedTab();
                    if (focusedTab && focusedTab instanceof SSHTabComponent) {
                        const sessionId = this.getOrCreateSessionId(focusedTab);
                        this.logger.info(`[findSSHSession] Found focused pane in split tab ${locator.tabIndex}, sessionId=${sessionId}`);
                        return { tab: focusedTab, sessionId };
                    }
                }
            }
            // tabIndex provided but no match - return null
            this.logger.warn(`[findSSHSession] tabIndex ${locator.tabIndex} did not resolve to an SSH tab`);
            return null;
        }

        // CASE 4: title provided
        if (locator.title) {
            const titleLower = locator.title.toLowerCase();
            const found = sshTabs.find(tab => tab.title?.toLowerCase().includes(titleLower));
            if (found) {
                const sessionId = this.getOrCreateSessionId(found);
                this.logger.info(`[findSSHSession] Found by title match: ${locator.title}, sessionId=${sessionId}`);
                return { tab: found, sessionId };
            }
            this.logger.warn(`[findSSHSession] No title match for: ${locator.title}`);
            return null;
        }

        // CASE 5: profileName provided (partial, case-insensitive - same semantics as terminal tools)
        if (locator.profileName) {
            const nameLower = locator.profileName.toLowerCase();
            const found = sshTabs.find(tab => (tab as any).profile?.name?.toLowerCase().includes(nameLower));
            if (found) {
                const sessionId = this.getOrCreateSessionId(found);
                this.logger.info(`[findSSHSession] Found by profileName match: ${locator.profileName}, sessionId=${sessionId}`);
                return { tab: found, sessionId };
            }
            this.logger.warn(`[findSSHSession] No profileName match for: ${locator.profileName}`);
            return null;
        }

        // Should not reach here, but if it does, return null
        this.logger.warn('[findSSHSession] No locator matched');
        return null;
    }

    /**
     * Invalidate cached SFTP session and clear Tabby's internal `sshSession.sftp` wrapper (Issue #14).
     *
     * In Tabby's `SSHSession.openSFTP()`, `this.sftp` is cached on the SSHSession
     * instance and never cleared unless manually reset. When a bastion or server drops
     * the idle SFTP subsystem channel overnight while the shell stays open, Tabby's
     * `openSFTP()` would otherwise keep returning the dead SFTPWrapper forever,
     * causing every operation to fail with SSH_FX_FAILURE (General failure).
     */
    private invalidateSFTPSession(sshSession: any): void {
        if (!sshSession) return;
        this.sftpSessionCache.delete(sshSession);

        const internalSftp = (sshSession as any).sftp;
        if (internalSftp) {
            try {
                internalSftp.end?.();
            } catch {
                // Ignore any error on ending a dead channel
            }
            try {
                delete (sshSession as any).sftp;
            } catch {
                (sshSession as any).sftp = undefined;
            }
        }
    }

    /**
     * Determine if an error indicates a broken/closed SFTP subsystem channel (Issue #14).
     */
    private isChannelFailureError(error: any): boolean {
        if (!error) return false;
        const msg = String(error.message || error);
        const code = error.code;
        return (
            code === 4 ||
            code === 'SSH_FX_FAILURE' ||
            msg.includes('SSH_FX_FAILURE') ||
            msg.includes('General failure') ||
            msg.includes('status_code: Failure') ||
            msg.includes('Channel closed') ||
            msg.includes('Connection lost') ||
            msg.includes('No response from server')
        );
    }

    /**
     * Format SFTP error with actionable hints for AI clients and users.
     */
    private formatSftpError(error: any, operation: string): { error: string; hint?: string } {
        const rawMessage = error?.message || String(error);
        if (this.isChannelFailureError(error)) {
            return {
                error: `SFTP channel failure during ${operation}: ${rawMessage}`,
                hint: 'The remote server/bastion dropped the idle SFTP subsystem channel while the shell stayed active. Reconnect the SSH tab (e.g. using reconnect_session) if auto-recovery was unable to restore the channel.'
            };
        }
        return { error: rawMessage };
    }

    /**
     * Execute an SFTP action with automatic single-retry channel recovery (Issue #14).
     * If the action fails due to a dead SFTP channel (e.g. overnight idle SSH_FX_FAILURE),
     * it invalidates the stale channel, opens a fresh one, and retries once automatically.
     */
    private async executeWithSftp<T>(
        sessionTab: any,
        operationName: string,
        action: (sftp: any) => Promise<T>
    ): Promise<T> {
        const sshSession = sessionTab?.sshSession;
        const sftp = await this.getSFTPSession(sessionTab);
        if (!sftp) {
            throw new Error('Could not open SFTP session');
        }

        try {
            return await action(sftp);
        } catch (error: any) {
            if (this.isChannelFailureError(error) && sshSession) {
                this.logger.warn(`[SFTP] ${operationName} failed with channel error: ${error.message || error}. Auto-invalidating stale channel and retrying once...`);
                this.invalidateSFTPSession(sshSession);
                const freshSftp = await this.getSFTPSession(sessionTab);
                if (freshSftp) {
                    return await action(freshSftp);
                }
            }
            throw error;
        }
    }

    private async getSFTPSession(sshTab: any): Promise<any> {
        try {
            const sshSession = sshTab.sshSession;
            if (!sshSession) {
                this.logger.debug('[getSFTPSession] No sshSession on tab');
                return null;
            }

            // Check if SSH session itself is still open
            if (!sshSession.open) {
                this.logger.debug('[getSFTPSession] sshSession.open is false');
                // Clear any stale cache entry and underlying wrapper
                this.invalidateSFTPSession(sshSession);
                return null;
            }

            // Check cache first
            const cached = this.sftpSessionCache.get(sshSession);
            if (cached) {
                const age = Date.now() - cached.createdAt;

                // Check TTL expiration (proactive cleanup before issues occur)
                if (age > this.SFTP_SESSION_TTL_MS) {
                    this.logger.info(`[getSFTPSession] SFTP session expired (age: ${Math.round(age / 1000)}s > TTL: ${this.SFTP_SESSION_TTL_MS / 1000}s). Recreating...`);
                    this.invalidateSFTPSession(sshSession);
                    // Fall through to create new session
                } else {
                    // CRITICAL: Validate cached session is still alive
                    // Even within TTL, network issues can cause session to become stale
                    try {
                        // Quick health check with a lightweight probe
                        const probe = typeof cached.sftpSession.realpath === 'function'
                            ? cached.sftpSession.realpath('.')
                            : cached.sftpSession.stat('/');
                        await Promise.race([
                            probe,
                            new Promise((_, reject) =>
                                setTimeout(() => reject(new Error('SFTP health check timeout')), 3000)
                            )
                        ]);
                        this.logger.debug(`[getSFTPSession] Cached SFTP session validated (age: ${Math.round(age / 1000)}s)`);
                        return cached.sftpSession;
                    } catch (healthError: any) {
                        // Cached session is stale/broken, invalidate both cache and Tabby's internal wrapper
                        this.logger.warn(`[getSFTPSession] Cached SFTP session failed health check: ${healthError.message}. Recreating...`);
                        this.invalidateSFTPSession(sshSession);
                        // Fall through to create new session
                    }
                }
            }

            // Check if openSFTP is available
            if (typeof sshSession.openSFTP !== 'function') {
                this.logger.debug('[getSFTPSession] sshSession.openSFTP is not a function');
                return null;
            }

            // Create new SFTP session
            this.logger.debug('[getSFTPSession] Opening new SFTP session...');
            const sftpSession = await sshSession.openSFTP();

            // Store with creation timestamp for TTL management
            this.sftpSessionCache.set(sshSession, {
                sftpSession,
                createdAt: Date.now()
            });
            this.logger.info('[getSFTPSession] New SFTP session opened and cached');

            // Cleanup old entries from disconnected sessions
            this.cleanupStaleSFTPSessions();

            return sftpSession;
        } catch (error: any) {
            this.logger.error('[getSFTPSession] Failed to open SFTP session:', error.message || error);
            return null;
        }
    }

    /**
     * Cleanup stale SFTP sessions from closed SSH connections
     * Called periodically when creating new sessions
     */
    private cleanupStaleSFTPSessions(): void {
        const now = Date.now();
        let cleaned = 0;

        for (const [sshSession, cached] of this.sftpSessionCache.entries()) {
            // Remove if SSH session is closed OR TTL expired
            if (sshSession.open === false || (now - cached.createdAt) > this.SFTP_SESSION_TTL_MS) {
                this.invalidateSFTPSession(sshSession);
                cleaned++;
            }
        }

        if (cleaned > 0) {
            this.logger.debug(`[cleanupStaleSFTPSessions] Removed ${cleaned} stale entries`);
        }
    }

    private readonly sessionSchema = {
        sessionId: z.string().optional().describe('SSH session ID (from get_session_list)'),
        tabIndex: z.number().optional().describe('Tab index of SSH session'),
        title: z.string().optional().describe('Match SSH session by tab title'),
        profileName: z.string().optional().describe('Match SSH session by profile name (partial, case-insensitive)')
    };

    // ============== BASIC SFTP OPERATIONS ==============

    private createListFilesTool(): McpTool {
        return {
            name: 'sftp_list_files',
            description: `List files in remote directory via SFTP.
Returns: Array of {name, path, isDirectory, size, modifiedTime}`,
            schema: z.object({
                ...this.sessionSchema,
                path: z.string().optional().describe('Remote directory path (default: "/")')
            }),
            handler: async (params: { sessionId?: string; tabIndex?: number; title?: string; path?: string }, context?: any) => {
                this.logger.info(`[sftp_list_files] Called with params: ${JSON.stringify(params)}`);
                const session = this.findSSHSession(params, McpActivityService.clientOf(context));
                if (!session) {
                    this.logger.warn('[sftp_list_files] No SSH session found');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'No SSH session found' }) }] };
                }
                this.logger.debug(`[sftp_list_files] Using session: ${session.sessionId}`);

                if (!await this.confirmSftpOperation('sftp_list_files', session.tab.title || 'SSH', params.path || '/', context)) {
                    return this.rejectedResponse('sftp_list_files');
                }

                try {
                    const remotePath = params.path || '/';
                    const files = await this.executeWithSftp<any[]>(session.tab, 'sftp_list_files', sftp => sftp.readdir(remotePath));
                    const fileList: SFTPFileInfo[] = files.map((f: any) => ({
                        name: f.name,
                        path: f.fullPath,
                        isDirectory: f.isDirectory,
                        isSymlink: f.isSymlink,
                        size: f.size,
                        mode: f.mode,
                        permissions: f.mode ? f.mode.toString(8) : '',
                        modifiedTime: f.modified?.toISOString() || 'unknown'
                    }));

                    this.logger.info(`[sftp_list_files] Success: ${fileList.length} files in ${remotePath}`);

                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: true,
                                sessionId: session.sessionId,
                                path: remotePath,
                                files: fileList,
                                count: fileList.length
                            }, null, 2)
                        }]
                    };
                } catch (error: any) {
                    const formatted = this.formatSftpError(error, 'sftp_list_files');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, ...formatted }) }] };
                }
            }
        };
    }

    private createReadFileTool(): McpTool {
        return {
            name: 'sftp_read_file',
            description: `Read remote file content via SFTP. For text files only.
Max size: Configurable in Settings (default: 1MB)`,
            schema: z.object({
                ...this.sessionSchema,
                path: z.string().describe('Remote file path to read'),
                maxSize: z.number().optional().describe('Max bytes (default: 1MB)')
            }),
            handler: async (params: { sessionId?: string; tabIndex?: number; title?: string; path: string; maxSize?: number }, context?: any) => {
                this.logger.info(`[sftp_read_file] Called: path=${params.path}`);
                const session = this.findSSHSession(params, McpActivityService.clientOf(context));
                if (!session) {
                    this.logger.warn('[sftp_read_file] No SSH session found');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'No SSH session found' }) }] };
                }

                if (!await this.confirmSftpOperation('sftp_read_file', session.tab.title || 'SSH', params.path, context)) {
                    return this.rejectedResponse('sftp_read_file');
                }

                try {
                    const result = await this.executeWithSftp(session.tab, 'sftp_read_file', async (sftp) => {
                        const stats = await sftp.stat(params.path);
                        const maxSize = params.maxSize || this.config.store.mcp?.sftp?.maxFileSize || 1024 * 1024;

                        if (stats.size > maxSize) {
                            return {
                                tooLarge: true,
                                statsSize: stats.size,
                                maxSize
                            };
                        }

                        const handle = await sftp.open(params.path, 1); // OPEN_READ
                        const chunks: Uint8Array[] = [];
                        try {
                            while (true) {
                                const chunk = await handle.read();
                                if (!chunk || chunk.length === 0) break;
                                chunks.push(chunk);
                            }
                        } finally {
                            await handle.close();
                        }

                        const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
                        const combined = new Uint8Array(totalLength);
                        let offset = 0;
                        for (const chunk of chunks) {
                            combined.set(chunk, offset);
                            offset += chunk.length;
                        }
                        const content = new TextDecoder('utf-8').decode(combined);
                        return { tooLarge: false, content, size: stats.size };
                    });

                    if (result.tooLarge) {
                        return {
                            content: [{
                                type: 'text', text: JSON.stringify({
                                    success: false,
                                    error: `File too large: ${result.statsSize} bytes (max: ${result.maxSize})`,
                                    hint: 'Use sftp_download to download the file locally'
                                })
                            }]
                        };
                    }

                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: true, sessionId: session.sessionId, path: params.path, size: result.size, content: result.content
                            })
                        }]
                    };
                } catch (error: any) {
                    const formatted = this.formatSftpError(error, 'sftp_read_file');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, ...formatted }) }] };
                }
            }
        };
    }

    private createWriteFileTool(): McpTool {
        return {
            name: 'sftp_write_file',
            description: `Write string content to remote file via SFTP.
For text content only. Use sftp_upload for binary files.`,
            schema: z.object({
                ...this.sessionSchema,
                path: z.string().describe('Remote file path'),
                content: z.string().describe('Text content to write'),
                append: z.boolean().optional().describe('Append instead of overwrite')
            }),
            handler: async (params: { sessionId?: string; tabIndex?: number; title?: string; path: string; content: string; append?: boolean }, context?: any) => {
                this.logger.info(`[sftp_write_file] Called: path=${params.path}, contentLen=${params.content?.length}, append=${params.append}`);
                const session = this.findSSHSession(params, McpActivityService.clientOf(context));
                if (!session) {
                    this.logger.warn('[sftp_write_file] No SSH session found');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'No SSH session found' }) }] };
                }

                const writeDetail = `${params.append ? 'APPEND' : 'WRITE'} ${params.path} (${params.content?.length ?? 0} chars)\nContent: ${JSON.stringify(params.content)}`;
                if (!await this.confirmSftpOperation('sftp_write_file', session.tab.title || 'SSH', writeDetail, context)) {
                    return this.rejectedResponse('sftp_write_file');
                }

                try {
                    const flags = params.append ? (2 | 8 | 4) : (2 | 8 | 16);
                    const data = new TextEncoder().encode(params.content);

                    await this.executeWithSftp(session.tab, 'sftp_write_file', async (sftp) => {
                        const handle = await sftp.open(params.path, flags);
                        try {
                            await handle.write(data);
                        } finally {
                            await handle.close();
                        }
                    });

                    this.logger.info(`[sftp_write_file] Success: ${data.length} bytes written to ${params.path}`);

                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: true, sessionId: session.sessionId, path: params.path, bytesWritten: data.length
                            })
                        }]
                    };
                } catch (error: any) {
                    const formatted = this.formatSftpError(error, 'sftp_write_file');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, ...formatted }) }] };
                }
            }
        };
    }

    private createMkdirTool(): McpTool {
        return {
            name: 'sftp_mkdir',
            description: 'Create directory on remote server via SFTP.',
            schema: z.object({
                ...this.sessionSchema,
                path: z.string().describe('Directory path to create')
            }),
            handler: async (params: { sessionId?: string; tabIndex?: number; title?: string; path: string }, context?: any) => {
                const session = this.findSSHSession(params, McpActivityService.clientOf(context));
                if (!session) {
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'No SSH session found' }) }] };
                }

                if (!await this.confirmSftpOperation('sftp_mkdir', session.tab.title || 'SSH', params.path, context)) {
                    return this.rejectedResponse('sftp_mkdir');
                }

                try {
                    await this.executeWithSftp(session.tab, 'sftp_mkdir', sftp => sftp.mkdir(params.path));
                    return { content: [{ type: 'text', text: JSON.stringify({ success: true, sessionId: session.sessionId, path: params.path }) }] };
                } catch (error: any) {
                    const formatted = this.formatSftpError(error, 'sftp_mkdir');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, ...formatted }) }] };
                }
            }
        };
    }

    private createDeleteTool(): McpTool {
        return {
            name: 'sftp_delete',
            description: 'Delete file or empty directory via SFTP.',
            schema: z.object({
                ...this.sessionSchema,
                path: z.string().describe('Path to delete'),
                isDirectory: z.boolean().optional().describe('Force treat as directory')
            }),
            handler: async (params: { sessionId?: string; tabIndex?: number; title?: string; path: string; isDirectory?: boolean }, context?: any) => {
                this.logger.info(`[sftp_delete] Called: path=${params.path}, isDirectory=${params.isDirectory}`);
                const session = this.findSSHSession(params, McpActivityService.clientOf(context));
                if (!session) {
                    this.logger.warn('[sftp_delete] No SSH session found');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'No SSH session found' }) }] };
                }

                if (!await this.confirmSftpOperation('sftp_delete', session.tab.title || 'SSH', `DELETE ${params.path}`, context)) {
                    return this.rejectedResponse('sftp_delete');
                }

                try {
                    let isDir = params.isDirectory;
                    await this.executeWithSftp(session.tab, 'sftp_delete', async (sftp) => {
                        if (isDir === undefined) {
                            try {
                                const stats = await sftp.stat(params.path);
                                isDir = stats.isDirectory;
                            } catch { isDir = false; }
                        }

                        if (isDir) {
                            await sftp.rmdir(params.path);
                        } else {
                            try {
                                await sftp.unlink(params.path);
                            } catch (unlinkError: any) {
                                // Try rmdir if unlink fails
                                await sftp.rmdir(params.path);
                            }
                        }
                    });

                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: true, sessionId: session.sessionId, path: params.path, type: isDir ? 'directory' : 'file'
                            })
                        }]
                    };
                } catch (error: any) {
                    const formatted = this.formatSftpError(error, 'sftp_delete');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, ...formatted }) }] };
                }
            }
        };
    }

    private createRenameTool(): McpTool {
        return {
            name: 'sftp_rename',
            description: 'Rename or move file/directory via SFTP.',
            schema: z.object({
                ...this.sessionSchema,
                sourcePath: z.string().describe('Current path'),
                destPath: z.string().describe('New path')
            }),
            handler: async (params: { sessionId?: string; tabIndex?: number; title?: string; sourcePath: string; destPath: string }, context?: any) => {
                const session = this.findSSHSession(params, McpActivityService.clientOf(context));
                if (!session) {
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'No SSH session found' }) }] };
                }

                if (!await this.confirmSftpOperation('sftp_rename', session.tab.title || 'SSH', `${params.sourcePath} → ${params.destPath}`, context)) {
                    return this.rejectedResponse('sftp_rename');
                }

                try {
                    await this.executeWithSftp(session.tab, 'sftp_rename', sftp => sftp.rename(params.sourcePath, params.destPath));
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: true, sessionId: session.sessionId, sourcePath: params.sourcePath, destPath: params.destPath
                            })
                        }]
                    };
                } catch (error: any) {
                    const formatted = this.formatSftpError(error, 'sftp_rename');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, ...formatted }) }] };
                }
            }
        };
    }

    private createStatTool(): McpTool {
        return {
            name: 'sftp_stat',
            description: 'Get file/directory info (exists, size, permissions, etc).',
            schema: z.object({
                ...this.sessionSchema,
                path: z.string().describe('Path to stat')
            }),
            handler: async (params: { sessionId?: string; tabIndex?: number; title?: string; path: string }, context?: any) => {
                const session = this.findSSHSession(params, McpActivityService.clientOf(context));
                if (!session) {
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'No SSH session found' }) }] };
                }

                if (!await this.confirmSftpOperation('sftp_stat', session.tab.title || 'SSH', params.path, context)) {
                    return this.rejectedResponse('sftp_stat');
                }

                try {
                    const stats = await this.executeWithSftp<any>(session.tab, 'sftp_stat', sftp => sftp.stat(params.path));
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: true, sessionId: session.sessionId, path: params.path, exists: true,
                                isDirectory: stats.isDirectory, isSymlink: stats.isSymlink, size: stats.size, mode: stats.mode,
                                modifiedTime: stats.modified?.toISOString() || 'unknown'
                            })
                        }]
                    };
                } catch (error: any) {
                    const errorStr = error.message || String(error);
                    if (errorStr.includes('No such file') || errorStr.includes('not found')) {
                        return {
                            content: [{
                                type: 'text', text: JSON.stringify({
                                    success: true, sessionId: session.sessionId, path: params.path, exists: false
                                })
                            }]
                        };
                    }
                    const formatted = this.formatSftpError(error, 'sftp_stat');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, ...formatted }) }] };
                }
            }
        };
    }

    // ============== FILE TRANSFER OPERATIONS ==============

    private createUploadTool(): McpTool {
        return {
            name: 'sftp_upload',
            description: `Upload a local file to a remote server via SFTP.

⚠️ IMPORTANT: Use these exact parameter names:
  • localPath (required): Absolute path to the local file to upload
  • remotePath (required): Destination path on the remote server
  • sync (optional): Wait for completion (default: true)

Example: { "localPath": "/home/user/file.txt", "remotePath": "/tmp/uploaded.txt" }

Max upload size is configurable in Tabby Settings → MCP → SFTP.`,
            schema: z.object({
                ...this.sessionSchema,
                localPath: z.string().describe('REQUIRED: Absolute path to local file (e.g., /home/user/file.txt)'),
                remotePath: z.string().describe('REQUIRED: Remote destination path (e.g., /tmp/uploaded.txt)'),
                sync: z.boolean().optional().describe('Wait for completion, default true. Set false to get transferId for async tracking')
            }),
            handler: async (params: {
                sessionId?: string; tabIndex?: number; title?: string;
                localPath: string; remotePath: string; sync?: boolean
            }, context?: any) => {
                this.logger.info(`[sftp_upload] Called: localPath=${params.localPath}, remotePath=${params.remotePath}, sync=${params.sync !== false}`);
                const session = this.findSSHSession(params, McpActivityService.clientOf(context));
                if (!session) {
                    this.logger.warn('[sftp_upload] No SSH session found');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'No SSH session found' }) }] };
                }
                this.logger.debug(`[sftp_upload] Using session: ${session.sessionId}`);

                if (!await this.confirmSftpOperation('sftp_upload', session.tab.title || 'SSH', `${params.localPath} → ${params.remotePath}`, context)) {
                    return this.rejectedResponse('sftp_upload');
                }

                // Check local file exists
                if (!fs.existsSync(params.localPath)) {
                    this.logger.warn(`[sftp_upload] Local file not found: ${params.localPath}`);
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false, error: `Local file not found: ${params.localPath}`
                            })
                        }]
                    };
                }

                const stats = fs.statSync(params.localPath);
                const maxSize = this.config.store.mcp?.sftp?.maxUploadSize || 10 * 1024 * 1024;

                if (stats.size > maxSize) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                error: `File too large: ${stats.size} bytes (max: ${maxSize})`,
                                hint: 'Increase max upload size in Settings → MCP → SFTP'
                            })
                        }]
                    };
                }

                const transferId = this.generateTransferId();
                const task: TransferTask = {
                    id: transferId,
                    type: 'upload',
                    localPath: params.localPath,
                    remotePath: params.remotePath,
                    sessionId: session.sessionId,
                    connectionName: session.tab.title || 'SSH Connection',
                    status: 'pending',
                    progress: 0,
                    bytesTransferred: 0,
                    totalBytes: stats.size,
                    startTime: Date.now(),
                    cancelRequested: false
                };
                this.transferTasks.set(transferId, task);
                this._transferTasksSubject.next(Array.from(this.transferTasks.values()));
                this.cleanupOldTransfers();

                const sync = params.sync !== false;

                const doUpload = async () => {
                    if (this.isTransferCancelled(task)) {
                        throw new Error('Transfer cancelled');
                    }
                    task.status = 'running';
                    this.emitTransferUpdate();
                    let fileUpload: StreamFileUpload | undefined;
                    try {
                        const sftpSession = await this.getSFTPSession(session.tab);
                        if (!sftpSession) {
                            throw new Error('Could not open SFTP session');
                        }

                        fileUpload = new StreamFileUpload(
                            params.localPath,
                            stats.size,
                            (bytes: number) => {
                                if (!this.isTransferCancelled(task)) {
                                    task.bytesTransferred = bytes;
                                    task.progress = Math.min(100, Math.round((bytes / task.totalBytes) * 100));
                                    task.speed = bytes / ((Date.now() - task.startTime) / 1000);
                                }
                            }
                        );
                        task.cancelCallback = () => {
                            this.logger.warn(`[SFTP] Cancelling upload: ${transferId}`);
                            fileUpload?.cancel();
                        };

                        if (this.isTransferCancelled(task)) {
                            fileUpload.cancel();
                            throw new Error('Transfer cancelled');
                        }

                        const sshSession = (session.tab as any).sshSession;
                        const uploadPromise = sftpSession.upload(params.remotePath, fileUpload);
                        const upload = fileUpload;
                        const result = await this.waitForTransferComplete(uploadPromise, upload, sshSession,
                            () => this.checkUpload(sftpSession, params.remotePath, upload.getCompletedBytes()));

                        if (this.isTransferCancelled(task)) {
                            throw new Error('Transfer cancelled');
                        }
                        if (result === 'confirmed') {
                            this.logger.info('[sftp_upload] Transfer confirmed without an answer from Tabby');
                        }

                        task.status = 'completed';
                        task.progress = 100;
                        task.totalBytes = task.bytesTransferred = upload.getCompletedBytes();
                        task.endTime = Date.now();
                        this.emitTransferUpdate();
                    } catch (error: any) {
                        if (!this.isTransferCancelled(task)) {
                            task.status = 'failed';
                            task.error = error.message || String(error);
                            if (this.isChannelFailureError(error)) {
                                this.invalidateSFTPSession((session.tab as any).sshSession);
                            }
                        }
                        task.endTime = Date.now();
                        this.emitTransferUpdate();
                        fileUpload?.cancel();
                        throw error;
                    } finally {
                        task.cancelCallback = undefined;
                        fileUpload?.close();
                    }
                };

                if (sync) {
                    try {
                        await doUpload();
                        return {
                            content: [{
                                type: 'text', text: JSON.stringify({
                                    success: true,
                                    transferId,
                                    localPath: params.localPath,
                                    remotePath: params.remotePath,
                                    bytesTransferred: task.bytesTransferred,
                                    duration: task.endTime! - task.startTime
                                })
                            }]
                        };
                    } catch (error: any) {
                        const formatted = this.formatSftpError(error, 'sftp_upload');
                        return {
                            content: [{
                                type: 'text', text: JSON.stringify({
                                    success: false, transferId, ...formatted
                                })
                            }]
                        };
                    }
                } else {
                    // Async mode - start upload in background
                    doUpload().catch(e => {
                        if (!this.isTransferCancelled(task)) {
                            this.logger.error('Async upload failed:', e);
                        }
                    });
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: true,
                                async: true,
                                transferId,
                                message: 'Upload started. Use sftp_get_transfer_status to check progress.'
                            })
                        }]
                    };
                }
            }
        };
    }

    private createDownloadTool(): McpTool {
        return {
            name: 'sftp_download',
            description: `Download a remote file to local path via SFTP.

⚠️ IMPORTANT: Use these exact parameter names:
  • remotePath (required): Path to the file on the remote server
  • localPath (required): Absolute path for local destination
  • sync (optional): Wait for completion (default: true)

Example: { "remotePath": "/tmp/remote.txt", "localPath": "/home/user/downloaded.txt" }

Max download size is configurable in Tabby Settings → MCP → SFTP.`,
            schema: z.object({
                ...this.sessionSchema,
                remotePath: z.string().describe('REQUIRED: Remote file path to download (e.g., /tmp/remote.txt)'),
                localPath: z.string().describe('REQUIRED: Local destination path, must be absolute (e.g., /home/user/file.txt)'),
                sync: z.boolean().optional().describe('Wait for completion, default true. Set false to get transferId for async tracking')
            }),
            handler: async (params: {
                sessionId?: string; tabIndex?: number; title?: string;
                remotePath: string; localPath: string; sync?: boolean
            }, context?: any) => {
                this.logger.info(`[sftp_download] Called: remotePath=${params.remotePath}, localPath=${params.localPath}, sync=${params.sync !== false}`);
                const session = this.findSSHSession(params, McpActivityService.clientOf(context));
                if (!session) {
                    this.logger.warn('[sftp_download] No SSH session found');
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'No SSH session found' }) }] };
                }
                this.logger.debug(`[sftp_download] Using session: ${session.sessionId}`);

                if (!await this.confirmSftpOperation('sftp_download', session.tab.title || 'SSH', `${params.remotePath} → ${params.localPath}`, context)) {
                    return this.rejectedResponse('sftp_download');
                }

                try {
                    const sftp = await this.getSFTPSession(session.tab);
                    if (!sftp) {
                        return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'Could not open SFTP session' }) }] };
                    }

                    // Check remote file size
                    let remoteStats;
                    try {
                        remoteStats = await sftp.stat(params.remotePath);
                    } catch (error: any) {
                        if (error.code === 'ENOENT' || error.message?.includes('No such file')) {
                            return {
                                content: [{
                                    type: 'text', text: JSON.stringify({
                                        success: false,
                                        error: `Remote file not found: ${params.remotePath}`
                                    })
                                }]
                            };
                        }
                        throw error;
                    }

                    const maxSize = this.config.store.mcp?.sftp?.maxDownloadSize || 10 * 1024 * 1024;

                    if (remoteStats.size > maxSize) {
                        return {
                            content: [{
                                type: 'text', text: JSON.stringify({
                                    success: false,
                                    error: `File too large: ${remoteStats.size} bytes (max: ${maxSize})`,
                                    hint: 'Increase max download size in Settings → MCP → SFTP'
                                })
                            }]
                        };
                    }

                    // Ensure local directory exists
                    const localDir = path.dirname(params.localPath);
                    if (!fs.existsSync(localDir)) {
                        fs.mkdirSync(localDir, { recursive: true });
                    }

                    const transferId = this.generateTransferId();
                    const task: TransferTask = {
                        id: transferId,
                        type: 'download',
                        localPath: params.localPath,
                        remotePath: params.remotePath,
                        sessionId: session.sessionId,
                        connectionName: session.tab.title || 'SSH Connection',
                        status: 'pending',
                        progress: 0,
                        bytesTransferred: 0,
                        totalBytes: remoteStats.size,
                        startTime: Date.now(),
                        cancelRequested: false
                    };
                    this.transferTasks.set(transferId, task);
                    this._transferTasksSubject.next(Array.from(this.transferTasks.values()));
                    this.cleanupOldTransfers();

                    const sync = params.sync !== false;

                    const doDownload = async () => {
                        if (this.isTransferCancelled(task)) {
                            throw new Error('Transfer cancelled');
                        }
                        task.status = 'running';
                        this.emitTransferUpdate();
                        let fileDownload: StreamFileDownload | undefined;
                        try {
                            const sftpSession = await this.getSFTPSession(session.tab);
                            if (!sftpSession) {
                                throw new Error('Could not open SFTP session');
                            }

                            fileDownload = new StreamFileDownload(
                                params.localPath,
                                remoteStats.size,
                                (bytes: number) => {
                                    if (!this.isTransferCancelled(task)) {
                                        task.bytesTransferred = bytes;
                                        task.progress = Math.min(100, Math.round((bytes / task.totalBytes) * 100));
                                        task.speed = bytes / ((Date.now() - task.startTime) / 1000);
                                    }
                                }
                            );
                            task.cancelCallback = () => {
                                this.logger.warn(`[SFTP] Cancelling download: ${transferId}`);
                                fileDownload?.cancel();
                            };

                            if (this.isTransferCancelled(task)) {
                                fileDownload.cancel();
                                throw new Error('Transfer cancelled');
                            }

                            const sshSession = (session.tab as any).sshSession;
                            const downloadPromise = sftpSession.download(params.remotePath, fileDownload);
                            const download = fileDownload;
                            const result = await this.waitForTransferComplete(downloadPromise, download, sshSession,
                                async () => ({ done: download.isQuiet(), progress: download.getCompletedBytes() }));

                            if (this.isTransferCancelled(task)) {
                                throw new Error('Transfer cancelled');
                            }
                            if (result === 'confirmed') {
                                this.logger.info('[sftp_download] Transfer confirmed without an answer from Tabby');
                            }

                            task.status = 'completed';
                            task.progress = 100;
                            task.totalBytes = task.bytesTransferred = download.getCompletedBytes();
                            task.endTime = Date.now();
                            this.emitTransferUpdate();
                        } catch (error: any) {
                            if (!this.isTransferCancelled(task)) {
                                task.status = 'failed';
                                task.error = error.message || String(error);
                                if (this.isChannelFailureError(error)) {
                                    this.invalidateSFTPSession((session.tab as any).sshSession);
                                }
                            }
                            task.endTime = Date.now();
                            this.emitTransferUpdate();
                            fileDownload?.cancel();
                            throw error;
                        } finally {
                            task.cancelCallback = undefined;
                            fileDownload?.close();
                        }
                    };

                    if (sync) {
                        try {
                            await doDownload();
                            return {
                                content: [{
                                    type: 'text', text: JSON.stringify({
                                        success: true,
                                        transferId,
                                        remotePath: params.remotePath,
                                        localPath: params.localPath,
                                        bytesTransferred: task.bytesTransferred,
                                        duration: task.endTime! - task.startTime
                                    })
                                }]
                            };
                        } catch (error: any) {
                            const formatted = this.formatSftpError(error, 'sftp_download');
                            return {
                                content: [{
                                    type: 'text', text: JSON.stringify({
                                        success: false, transferId, ...formatted
                                    })
                                }]
                            };
                        }
                    } else {
                        doDownload().catch(e => {
                            if (!this.isTransferCancelled(task)) {
                                this.logger.error('Async download failed:', e);
                            }
                        });
                        return {
                            content: [{
                                type: 'text', text: JSON.stringify({
                                    success: true,
                                    async: true,
                                    transferId,
                                    message: 'Download started. Use sftp_get_transfer_status to check progress.'
                                })
                            }]
                        };
                    }
                } catch (error: any) {
                    return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: error.message || String(error) }) }] };
                }
            }
        };
    }

    private createGetTransferStatusTool(): McpTool {
        return {
            name: 'sftp_get_transfer_status',
            description: 'Get status and progress of a file transfer task.',
            schema: z.object({
                transferId: z.string().describe('Transfer task ID from sftp_upload/sftp_download')
            }),
            handler: async (params: { transferId: string }) => {
                const task = this.transferTasks.get(params.transferId);
                if (!task) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false, error: 'Transfer not found', transferId: params.transferId
                            })
                        }]
                    };
                }

                return {
                    content: [{
                        type: 'text', text: JSON.stringify({
                            success: true,
                            transferId: task.id,
                            type: task.type,
                            status: task.status,
                            progress: task.progress,
                            bytesTransferred: task.bytesTransferred,
                            totalBytes: task.totalBytes,
                            speed: task.speed,
                            localPath: task.localPath,
                            remotePath: task.remotePath,
                            startTime: new Date(task.startTime).toISOString(),
                            endTime: task.endTime ? new Date(task.endTime).toISOString() : undefined,
                            duration: task.endTime ? task.endTime - task.startTime : Date.now() - task.startTime,
                            error: task.error
                        })
                    }]
                };
            }
        };
    }

    private createListTransfersTool(): McpTool {
        return {
            name: 'sftp_list_transfers',
            description: 'List all active and recent file transfers.',
            schema: z.object({
                status: z.enum(['all', 'active', 'completed', 'failed']).optional().describe('Filter by status')
            }),
            handler: async (params: { status?: string }) => {
                let tasks = Array.from(this.transferTasks.values());

                if (params.status && params.status !== 'all') {
                    if (params.status === 'active') {
                        tasks = tasks.filter(t => t.status === 'pending' || t.status === 'running');
                    } else {
                        tasks = tasks.filter(t => t.status === params.status);
                    }
                }

                // Sort by start time descending
                tasks.sort((a, b) => b.startTime - a.startTime);

                return {
                    content: [{
                        type: 'text', text: JSON.stringify({
                            success: true,
                            count: tasks.length,
                            transfers: tasks.map(t => ({
                                id: t.id,
                                type: t.type,
                                status: t.status,
                                progress: t.progress,
                                localPath: t.localPath,
                                remotePath: t.remotePath,
                                bytesTransferred: t.bytesTransferred,
                                totalBytes: t.totalBytes
                            }))
                        }, null, 2)
                    }]
                };
            }
        };
    }

    private createCancelTransferTool(): McpTool {
        return {
            name: 'sftp_cancel_transfer',
            description: 'Cancel an active file transfer.',
            schema: z.object({
                transferId: z.string().describe('Transfer task ID to cancel')
            }),
            handler: async (params: { transferId: string }, context?: any) => {
                const task = this.transferTasks.get(params.transferId);
                if (!task) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false, error: 'Transfer not found'
                            })
                        }]
                    };
                }

                if (task.status !== 'pending' && task.status !== 'running') {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false, error: `Cannot cancel transfer in status: ${task.status}`
                            })
                        }]
                    };
                }

                if (!await this.confirmSftpOperation(
                    'sftp_cancel_transfer',
                    task.connectionName,
                    `${task.type}: ${task.localPath} ↔ ${task.remotePath}`, context
                )) {
                    return this.rejectedResponse('sftp_cancel_transfer');
                }

                // Use the same path as the UI cancel button: invokes cancelCallback to
                // actually terminate the underlying stream/session, not just flip status
                const cancelled = this.cancelTransferById(params.transferId);

                return {
                    content: [{
                        type: 'text', text: JSON.stringify({
                            success: cancelled,
                            transferId: params.transferId,
                            message: cancelled ? 'Transfer cancelled' : 'Transfer could not be cancelled'
                        })
                    }]
                };
            }
        };
    }
}

/** What is known about a transfer whose data has all passed */
interface TransferCheck {
    done: boolean;
    /** Changes while the server is still working on it */
    progress?: number;
}

/**
 * The parts of Tabby's FileTransfer that its SFTP session and UI may call besides reading and writing.
 * Tabby reports why a transfer failed with setStatus(); without it, that call's TypeError hides the reason.
 */
abstract class TransferState {
    private status = '';
    private readonly started = Date.now();

    abstract getSize(): number;
    abstract getCompletedBytes(): number;

    getStatus(): string { return this.status; }
    setStatus(status: string): void { this.status = status; }
    getTotalSize(): number { return this.getSize(); }
    setTotalSize(_size: number): void { /* the size is known from the start */ }
    setCompleted(_completed: boolean): void { /* follows from the bytes transferred */ }
    getSpeed(): number { return this.getCompletedBytes() * 1000 / Math.max(1, Date.now() - this.started); }
}

/**
 * Stream-based FileUpload adapter for SFTP upload
 * Reads file in chunks to prevent OOM on large files
 */
export class StreamFileUpload extends TransferState {
    private fd: number | null = null;
    private name: string;
    private filePath: string;
    private size: number;
    private position = 0;
    private ended = false;
    private readonly chunkSize = 64 * 1024; // 64KB chunks
    private onProgress: (bytes: number) => void;
    private cancelled = false;

    constructor(filePath: string, size: number, onProgress?: (bytes: number) => void) {
        super();
        this.name = path.basename(filePath);
        this.filePath = filePath;
        this.size = size;
        this.onProgress = onProgress || (() => { });
    }

    open(): void {
        if (this.fd === null) {
            this.fd = fs.openSync(this.filePath, 'r');
        }
    }

    getName(): string { return this.name; }
    getSize(): number { return this.size; }
    getMode(): number { return 0o644; }
    getCompletedBytes(): number { return this.position; }
    /** Tabby has asked for more and learned that there is none: everything before is written */
    isComplete(): boolean { return this.ended; }
    isCancelled(): boolean { return this.cancelled; }

    cancel(): void {
        this.cancelled = true;
        this.close();
    }

    async read(): Promise<Uint8Array> {
        if (this.cancelled) throw new Error('Transfer cancelled');
        if (this.fd === null) this.open();

        if (this.position >= this.size) {
            this.ended = true;
            return new Uint8Array(0);
        }

        const buffer = Buffer.alloc(this.chunkSize);
        const bytesRead = fs.readSync(this.fd!, buffer, 0, this.chunkSize, this.position);

        if (bytesRead === 0) {
            this.ended = true;
            return new Uint8Array(0);
        }

        this.position += bytesRead;
        this.onProgress(this.position);

        return new Uint8Array(buffer.subarray(0, bytesRead));
    }

    // Required by some SFTP implementations
    async readAll(): Promise<Uint8Array> {
        throw new Error('readAll not supported for stream upload (file too large)');
    }

    close(): void {
        if (this.fd !== null) {
            try {
                fs.closeSync(this.fd);
            } catch (e) {
                // Ignore close errors
            }
            this.fd = null;
        }
    }
}

/**
 * Stream-based FileDownload adapter for SFTP download
 * Writes file in chunks to prevent OOM and enable immediate disk persistence
 */
export class StreamFileDownload extends TransferState {
    private fd: number | null = null;
    private name: string;
    private filePath: string;
    private expectedSize: number;
    private bytesReceived = 0;
    private lastWrite = 0;
    private closed = false;
    private onProgress: (bytes: number) => void;
    private cancelled = false;

    constructor(filePath: string, size: number, onProgress?: (bytes: number) => void) {
        super();
        this.name = path.basename(filePath);
        this.filePath = filePath;
        this.expectedSize = size;
        this.onProgress = onProgress || (() => { });
    }

    open(): void {
        if (this.fd === null) {
            // Ensure directory exists
            const dir = path.dirname(this.filePath);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            // Open for writing, create if not exists, truncate if exists
            this.fd = fs.openSync(this.filePath, 'w');
        }
    }

    getName(): string { return this.name; }
    getSize(): number { return this.expectedSize; }
    getMode(): number { return 0o644; }
    getCompletedBytes(): number { return this.bytesReceived; }
    isComplete(): boolean { return this.bytesReceived >= this.expectedSize; }
    /** Data came, and no more of it for a while */
    isQuiet(): boolean { return this.bytesReceived > 0 && Date.now() - this.lastWrite > 3000; }
    isCancelled(): boolean { return this.cancelled; }

    cancel(): void {
        this.cancelled = true;
        this.close();
    }

    async write(buffer: Uint8Array): Promise<void> {
        if (this.cancelled) throw new Error('Transfer cancelled');
        // Opening the file again would empty it
        if (this.closed) throw new Error('Transfer already finished');
        if (this.fd === null) this.open();

        fs.writeSync(this.fd!, buffer);
        this.bytesReceived += buffer.length;
        this.lastWrite = Date.now();
        this.onProgress(this.bytesReceived);
    }

    // Deprecated: No longer needed as we write correctly to disk
    getData(): Uint8Array {
        return new Uint8Array(0);
    }

    close(): void {
        // An empty file has no write() that would create it
        if (!this.closed && !this.cancelled && this.bytesReceived === 0) {
            this.open();
        }
        this.closed = true;
        if (this.fd !== null) {
            try {
                fs.closeSync(this.fd);
            } catch (e) {
                // Ignore close errors
            }
            this.fd = null;
        }
    }
}
