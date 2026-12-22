import { Injectable } from '@angular/core';
import { ConfigService } from 'tabby-core';
import { McpService } from '../../services/mcpService';
import { McpI18nService } from '../../services/i18n.service';
import { DialogService } from '../../services/dialog.service';
import { McpLoggerService } from '../../services/mcpLogger.service';
import { PluginUpdateService } from '../../services/pluginUpdate.service';
import { PLUGIN_VERSION } from '../../version';

export type SettingsSection = 'overview' | 'connection' | 'approvals' | 'appearance' | 'execution' | 'sftp' | 'advanced' | 'releases';

export const SETTINGS_SECTIONS: SettingsSection[] = ['overview', 'connection', 'approvals', 'appearance', 'execution', 'sftp', 'advanced', 'releases'];

const LAST_SECTION_KEY = 'tabby-mcp.settings.section';

/**
 * State shared by the settings shell and its sections: config defaults for
 * stores written by older versions, saving with restart prompts, URLs and
 * small helpers. Config keys are the same as before the settings redesign.
 */
@Injectable()
export class McpSettingsContext {
    readonly version = PLUGIN_VERSION;
    saveMessage = '';
    section: SettingsSection = 'overview';
    updateAvailable = false;
    latestVersion = '';
    updateBusy = false;
    updateError = '';
    private saveTimer?: ReturnType<typeof setTimeout>;
    private lastEnvironmentDetectionEnabled = false;
    private lastSftpEnabled = true;
    private lastPort = 3001;
    private lastBindAddress = '127.0.0.1';

    constructor(
        public config: ConfigService,
        public mcpService: McpService,
        private i18n: McpI18nService,
        private dialogService: DialogService,
        private logger: McpLoggerService,
        private pluginUpdate: PluginUpdateService
    ) { }

    get mcp(): any {
        return this.config.store.mcp;
    }

    init(): void {
        this.ensureDefaults();
        this.lastEnvironmentDetectionEnabled = this.mcp.environmentDetection.enabled === true;
        this.lastSftpEnabled = this.mcp.sftp.enabled !== false;
        this.lastPort = this.mcp.port || 3001;
        this.lastBindAddress = this.mcp.bindAddress;
        try {
            const stored = window.localStorage?.getItem(LAST_SECTION_KEY) as SettingsSection | null;
            if (stored && SETTINGS_SECTIONS.includes(stored)) {
                this.section = stored;
            }
        } catch {
            // Storage unavailable: start on the overview.
        }
    }

    /** Result of the last update check: idle (not checked), checking, latest, available, failed. */
    updateCheck: 'idle' | 'checking' | 'latest' | 'available' | 'failed' = 'idle';

    async checkForUpdate(): Promise<void> {
        this.updateCheck = 'checking';
        try {
            const info = await this.pluginUpdate.check();
            this.updateAvailable = info.available;
            this.latestVersion = info.latest;
            this.updateCheck = info.available ? 'available' : 'latest';
        } catch (error) {
            this.updateCheck = 'failed';
            this.logger.debug('Plugin update check failed:', error);
        }
    }

    async installUpdate(): Promise<void> {
        await this.installVersion(this.latestVersion);
    }

    /** Install any published version (update, or switch back to an earlier one) and restart Tabby. */
    async installVersion(version: string): Promise<void> {
        if (!version || this.updateBusy) {
            return;
        }
        const confirmed = await this.ask(
            this.t('mcp.update.install'),
            'tabby-mcp-server',
            this.t('mcp.update.confirm', { version })
        );
        if (!confirmed) {
            return;
        }
        this.updateBusy = true;
        this.updateError = '';
        try {
            await this.pluginUpdate.install(version);
            this.flash(this.t('mcp.update.restart'));
        } catch (error: any) {
            this.updateError = error?.message || String(error);
        } finally {
            this.updateBusy = false;
        }
    }

    get locale(): string {
        return this.i18n.getLocale();
    }

    selectSection(section: SettingsSection): void {
        this.section = section;
        try {
            window.localStorage?.setItem(LAST_SECTION_KEY, section);
        } catch {
            // Not persisted; harmless.
        }
    }

    /** Fill in groups and fields that configs written by older versions do not have. */
    private ensureDefaults(): void {
        const mcp = this.mcp;
        mcp.timing ??= { pollInterval: 100, initialDelay: 0, sessionStableChecks: 5, sessionPollInterval: 200 };
        mcp.sessionTracking ??= { useStableIds: true, includeProfileInfo: true, includePid: true, includeCwd: true };
        mcp.backgroundExecution ??= { enabled: false, wakeRestoredTabs: false };
        mcp.backgroundExecution.wakeRestoredTabs ??= false;
        mcp.autoAbortOnTimeout ??= false;
        mcp.sftp ??= {
            enabled: true,
            maxFileSize: 1024 * 1024,
            maxUploadSize: 10 * 1024 * 1024 * 1024,
            maxDownloadSize: 10 * 1024 * 1024 * 1024,
            timeout: 60000
        };
        mcp.sftp.maxUploadSize ??= 10 * 1024 * 1024 * 1024;
        mcp.sftp.maxDownloadSize ??= 10 * 1024 * 1024 * 1024;
        mcp.environmentDetection ??= { enabled: false, useEnhancedHeuristics: true, mode: 'heuristic' };
        mcp.authentication ??= { enabled: false, apiKeys: [] };
        mcp.activity ??= {};
        mcp.activity.showIndicators ??= true;
        mcp.activity.groupTabs ??= true;
        mcp.activity.tabStyle ??= 'ring';
        mcp.activity.animate ??= true;
        mcp.activity.terminalChip ??= 'always';
        mcp.activity.frame ??= true;
        mcp.activity.clients ??= [];
        mcp.showGuide ??= true;
        mcp.activity.lockInput ??= false;
        mcp.activity.recentSeconds ??= 30;
        mcp.activity.dockBadge ??= true;
        mcp.closeConfirmation ??= 'others';
        mcp.tabAccess ??= {};
        mcp.tabAccess.mode ??= 'all';
        mcp.tabAccess.rules ??= [];
        mcp.tabAccess.separateClients ??= false;
        mcp.sessionIdleMinutes ??= 10;
        mcp.pairProgrammingMode.confirmFileOperations ??= true;
        if (!mcp.bindAddress) {
            mcp.bindAddress = '127.0.0.1';
        }
        if (!Array.isArray(mcp.allowedHostnames)) {
            mcp.allowedHostnames = [];
        }
    }

    t(key: string, params?: Record<string, string | number>): string {
        return this.i18n.t(key, params);
    }

    get isRunning(): boolean {
        return this.mcpService.isServerRunning();
    }

    async save(): Promise<void> {
        const mcp = this.mcp;
        mcp.bindAddress = this.mcpService.getBindAddress();
        if (!Array.isArray(mcp.allowedHostnames)) {
            mcp.allowedHostnames = [];
        }
        const environmentDetectionEnabled = mcp.environmentDetection?.enabled === true;
        const sftpEnabled = mcp.sftp?.enabled !== false;
        const endpointChanged = (mcp.port || 3001) !== this.lastPort
            || (mcp.bindAddress || '127.0.0.1') !== this.lastBindAddress;
        const toolVisibilityChanged = environmentDetectionEnabled !== this.lastEnvironmentDetectionEnabled
            || sftpEnabled !== this.lastSftpEnabled;

        await this.config.save();
        this.lastEnvironmentDetectionEnabled = environmentDetectionEnabled;
        this.lastSftpEnabled = sftpEnabled;
        this.lastPort = mcp.port || 3001;
        this.lastBindAddress = mcp.bindAddress || '127.0.0.1';

        if ((toolVisibilityChanged || endpointChanged) && this.isRunning) {
            // Non-blocking dialog: native confirm() breaks keyboard/IME focus (Issue #7)
            const shouldRestart = await this.dialogService.showOperationConfirmation(
                this.t('mcp.server.restart'),
                'MCP',
                this.t(toolVisibilityChanged ? 'mcp.tools.restart.confirm' : 'mcp.config.restart.confirm')
            );
            if (shouldRestart) {
                await this.mcpService.restartServer();
                this.flash(this.t('mcp.tools.restart.done'));
            } else {
                this.flash(this.t('mcp.tools.restart.later'));
            }
        } else {
            this.flash(this.t('mcp.common.saved'));
        }
    }

    flash(message: string): void {
        this.saveMessage = message;
        if (this.saveTimer) {
            clearTimeout(this.saveTimer);
        }
        this.saveTimer = setTimeout(() => { this.saveMessage = ''; }, 2500);
    }

    ask(title: string, target: string, message: string): Promise<boolean> {
        return this.dialogService.showOperationConfirmation(title, target, message);
    }

    isWideBind(): boolean {
        return this.mcpService.getBindAddress() !== '127.0.0.1';
    }

    isAuthenticationRequired(): boolean {
        return this.isWideBind() || this.mcp?.authentication?.enabled === true;
    }

    private baseUrl(): string {
        return `http://${this.mcpService.getAdvertisedHost()}:${this.mcp?.port || 3001}`;
    }

    getMcpUrl(): string { return `${this.baseUrl()}/mcp`; }
    getSseUrl(): string { return `${this.baseUrl()}/sse`; }
    getHealthUrl(): string { return `${this.baseUrl()}/health`; }

    getConfigExample(apiKey = ''): string {
        return JSON.stringify({
            mcpServers: {
                'Tabby MCP': {
                    type: 'streamable_http',
                    url: this.getMcpUrl(),
                    ...(this.isAuthenticationRequired()
                        ? { headers: { Authorization: `Bearer ${apiKey || '<paste your API key here>'}` } }
                        : {})
                }
            }
        }, null, 2);
    }

    async copyText(value: string): Promise<void> {
        if (!value) {
            return;
        }
        try {
            await navigator.clipboard.writeText(value);
            this.flash(this.t('mcp.common.copied'));
        } catch (error) {
            this.logger.warn('Clipboard write failed:', error);
        }
    }

    openUrl(url: string): void {
        const electronRequire = typeof window !== 'undefined' ? (window as any).require : undefined;
        if (electronRequire) {
            try {
                electronRequire('electron').shell.openExternal(url);
                return;
            } catch {
                // Fall through to window.open.
            }
        }
        window.open(url, '_blank');
    }
}
