import { Injectable } from '@angular/core';
import { ConfigService } from 'tabby-core';
import { Subject } from 'rxjs';
import { McpLoggerService } from './mcpLogger.service';
import { McpI18nService } from './i18n.service';
import { ActivityOverlay, OverlayLevel } from './activityOverlay';
import { clientColor, clientDisplayName, clientTextColor } from '../utils/clientIdentity';

/** Who is calling (see McpService: handlers receive it as `extra.mcpClient`). */
export interface ActivityClient {
    sessionId: string;
    name: string;
    /** Name with a number when several clients of that name are connected */
    label?: string;
}

/** Client that opened a terminal; on the tab instance, saved and restored with it (McpTabAccessService). */
export const OPENED_BY_KEY = 'mcpOpenedBy';

const nameOf = (client: ActivityClient): string => client.label || client.name;

export interface ActivityInfo {
    client: ActivityClient;
    tool: string;
    /** Wait limit of the call; drives the tab progress bar. */
    timeoutMs?: number;
}

export interface ActivityLease {
    readonly since: number;
    /** Ends the activity; safe to call more than once. */
    release(): void;
}

export type AcquireResult =
    | { ok: true; lease: ActivityLease; waitedMs: number }
    | { ok: false; busy: BusyDescription; cancelled?: boolean };

export interface ActivityRow {
    /** The terminal (pane) the row is about */
    tab: any;
    title: string;
    client: string;
    tool: string;
    runningForMs?: number;
    lastUsedMsAgo?: number;
}

export interface BusyDescription {
    client: string;
    tool: string;
    runningForMs: number;
}

interface Holder extends ActivityInfo {
    since: number;
    onStop?: () => void;
    takenOver: boolean;
}

interface TabState {
    holder?: Holder;
    waiters: Array<() => void>;
    lastUsed?: { client: ActivityClient; tool: string; at: number };
    overlay?: ActivityOverlay;
    progressTimer?: ReturnType<typeof setInterval>;
    destroySub?: { unsubscribe(): void };
    patchedSendInput?: { previousOwn?: any };
    accessMarker?: AccessMarker;
}

/** Tag for terminals the user blocked, or allowed while only allowed terminals are accessible. */
export type AccessMarker = 'blocked' | 'allowed' | undefined;

const ANONYMOUS: ActivityClient = { sessionId: '', name: 'HTTP API' };

/**
 * Tracks which terminal tabs AI clients are using so several clients can share Tabby (Issue #22):
 * - one command at a time per terminal (exec_command waits for the tab instead of interleaving),
 * - a frame and status chip in the terminal, the tab progress bar and an optional Dock badge,
 * - optionally ignoring the user's typing in that terminal while an AI command runs there.
 */
@Injectable({ providedIn: 'root' })
export class McpActivityService {
    readonly changed$ = new Subject<void>();
    private states = new Map<any, TabState>();
    private ticker?: ReturnType<typeof setInterval>;
    private mcpWriting = false;
    private lastBadge = '';

    constructor(
        private config: ConfigService,
        private logger: McpLoggerService,
        private i18n: McpI18nService
    ) {
        // Colors, names and what to show can change at any time
        this.config.changed$?.subscribe(() => Array.from(this.states.keys()).forEach(tab => this.render(tab)));
    }

    static clientOf(context: any): ActivityClient {
        const client = context?.mcpClient;
        return client && typeof client.name === 'string' ? client : ANONYMOUS;
    }

    private get settings(): { chip: 'always' | 'busy' | 'never'; frame: boolean; showIndicators: boolean; lockInput: boolean; recentSeconds: number; dockBadge: boolean } {
        const activity = this.config.store?.mcp?.activity || {};
        const recent = Number(activity.recentSeconds);
        return {
            showIndicators: activity.showIndicators !== false,
            chip: activity.terminalChip === 'busy' || activity.terminalChip === 'never' ? activity.terminalChip : 'always',
            frame: activity.frame !== false,
            lockInput: activity.lockInput === true,
            recentSeconds: Number.isFinite(recent) && recent >= 0 ? Math.min(recent, 3600) : 30,
            dockBadge: activity.dockBadge !== false
        };
    }

    /**
     * Run exclusively in a terminal. Waits while another call holds it (FIFO), up to `waitMs`
     * or until `signal` aborts.
     */
    async acquire(tab: any, info: ActivityInfo, waitMs: number, signal?: AbortSignal, onStop?: () => void): Promise<AcquireResult> {
        const state = this.stateFor(tab);
        const started = Date.now();
        while (state.holder) {
            const remaining = waitMs - (Date.now() - started);
            if (remaining <= 0 || signal?.aborted) {
                return { ok: false, busy: this.describeHolder(state.holder), cancelled: signal?.aborted };
            }
            await new Promise<void>(resolve => {
                const timer = setTimeout(done, remaining);
                const onAbort = () => done();
                function done() {
                    clearTimeout(timer);
                    signal?.removeEventListener('abort', onAbort);
                    const index = state.waiters.indexOf(done);
                    if (index >= 0) {
                        state.waiters.splice(index, 1);
                    }
                    resolve();
                }
                state.waiters.push(done);
                signal?.addEventListener('abort', onAbort, { once: true });
            });
        }

        const holder: Holder = { ...info, since: Date.now(), onStop, takenOver: false };
        state.holder = holder;
        this.startProgress(tab, state);
        if (this.settings.lockInput) {
            this.lockInput(tab, state);
        }
        this.update(tab);

        let released = false;
        const lease: ActivityLease = {
            since: holder.since,
            release: () => {
                if (released) {
                    return;
                }
                released = true;
                if (state.holder === holder) {
                    state.holder = undefined;
                    state.lastUsed = { client: holder.client, tool: holder.tool, at: Date.now() };
                    this.stopProgress(tab, state);
                    this.unlockInput(tab, state);
                    state.waiters.shift()?.();
                    this.update(tab);
                }
            }
        };
        return { ok: true, lease, waitedMs: holder.since - started };
    }

    /** Current exclusive holder of a terminal, if it is not `client`. */
    busyForOthers(tab: any, client: ActivityClient): BusyDescription | undefined {
        const holder = this.states.get(tab)?.holder;
        if (!holder || (client.sessionId && holder.client.sessionId === client.sessionId)) {
            return undefined;
        }
        return this.describeHolder(holder);
    }

    /** Wait until no other client runs a command in this terminal (for send_input and similar). */
    async waitForOthers(tab: any, client: ActivityClient, waitMs: number, signal?: AbortSignal): Promise<BusyDescription | undefined> {
        const started = Date.now();
        let busy = this.busyForOthers(tab, client);
        while (busy && Date.now() - started < waitMs && !signal?.aborted) {
            await new Promise(resolve => setTimeout(resolve, 100));
            busy = this.busyForOthers(tab, client);
        }
        return busy;
    }

    /** Record a non-exclusive use (input, Ctrl+C, reconnect). */
    touch(tab: any, client: ActivityClient, tool: string): void {
        const state = this.stateFor(tab);
        state.lastUsed = { client, tool, at: Date.now() };
        this.update(tab);
    }

    markOpened(tab: any, client: ActivityClient): void {
        const state = this.stateFor(tab);
        tab[OPENED_BY_KEY] = { sessionId: client.sessionId, name: client.name, label: client.label };
        tab.recoveryStateChangedHint?.next?.();
        state.lastUsed = { client, tool: 'open', at: Date.now() };
        this.update(tab);
    }

    openedBy(tab: any): ActivityClient | undefined {
        const client = tab?.[OPENED_BY_KEY];
        return client && typeof client.name === 'string' ? client : undefined;
    }

    isBusy(tab: any): boolean {
        return !!this.states.get(tab)?.holder;
    }

    isBlocked(tab: any): boolean {
        return this.states.get(tab)?.accessMarker === 'blocked';
    }

    /** Client working in a terminal now or a moment ago. */
    userOf(tab: any): ActivityClient | undefined {
        const state = this.states.get(tab);
        return state?.holder?.client
            ?? (state?.lastUsed && Date.now() - state.lastUsed.at < this.settings.recentSeconds * 1000 ? state.lastUsed.client : undefined);
    }

    /** What runs in a terminal, for the context menu. */
    runningIn(tab: any): { client: ActivityClient; tool: string; time: string; stop?: () => void } | undefined {
        const holder = this.states.get(tab)?.holder;
        return holder && {
            client: holder.client,
            tool: holder.tool,
            time: formatDuration(Date.now() - holder.since),
            stop: holder.onStop && (() => this.stopHolder(tab))
        };
    }

    /** Set by McpTabAccessService. */
    setAccessMarker(tab: any, marker: AccessMarker): void {
        const state = this.states.get(tab);
        // A restored terminal opened by AI has no state yet but shows its tag
        if (state ? state.accessMarker === marker : !marker && !this.openedBy(tab)) {
            return;
        }
        this.stateFor(tab).accessMarker = marker;
        this.render(tab);
    }

    /** Write to a terminal on behalf of MCP; passes an input lock set by this service. */
    send(tab: any, data: string): void {
        this.mcpWriting = true;
        try {
            tab.sendInput(data);
        } finally {
            this.mcpWriting = false;
        }
    }

    /** Activity summary for get_session_list; undefined when no client has used the tab. */
    describe(tab: any, client?: ActivityClient): any {
        const state = this.states.get(tab);
        const opener = this.openedBy(tab);
        if (!state?.holder && !state?.lastUsed && !opener) {
            return undefined;
        }
        const now = Date.now();
        return {
            ...(state?.holder ? { busy: this.describeHolder(state.holder) } : {}),
            ...(state?.lastUsed ? {
                lastUsedBy: nameOf(state.lastUsed.client),
                lastTool: state.lastUsed.tool,
                lastUsedMsAgo: now - state.lastUsed.at
            } : {}),
            ...(opener ? { openedBy: nameOf(opener), openedByYou: opener.sessionId === client?.sessionId } : {})
        };
    }

    busyCount(): number {
        let count = 0;
        for (const state of this.states.values()) {
            if (state.holder) {
                count++;
            }
        }
        return count;
    }

    /** Tabs currently used by AI clients, for the settings overview. */
    snapshot(): ActivityRow[] {
        const now = Date.now();
        const rows: ActivityRow[] = [];
        for (const [tab, state] of this.states) {
            const title = String(tab?.customTitle || tab?.title || '');
            if (state.holder) {
                rows.push({ tab, title, client: nameOf(state.holder.client), tool: state.holder.tool, runningForMs: now - state.holder.since });
            } else if (state.lastUsed && now - state.lastUsed.at < this.settings.recentSeconds * 1000) {
                rows.push({ tab, title, client: nameOf(state.lastUsed.client), tool: state.lastUsed.tool, lastUsedMsAgo: now - state.lastUsed.at });
            }
        }
        return rows;
    }

    private describeHolder(holder: Holder): BusyDescription {
        return { client: nameOf(holder.client), tool: holder.tool, runningForMs: Date.now() - holder.since };
    }

    private stateFor(tab: any): TabState {
        let state = this.states.get(tab);
        if (!state) {
            state = { waiters: [] };
            this.states.set(tab, state);
            const destroyed = tab?.destroyed$;
            if (destroyed && typeof destroyed.subscribe === 'function') {
                state.destroySub = destroyed.subscribe(() => this.dispose(tab));
            }
        }
        return state;
    }

    private dispose(tab: any): void {
        const state = this.states.get(tab);
        if (!state) {
            return;
        }
        this.stopProgress(tab, state);
        this.unlockInput(tab, state);
        state.overlay?.destroy();
        state.destroySub?.unsubscribe();
        state.waiters.splice(0).forEach(wake => wake());
        this.states.delete(tab);
        this.update();
    }

    // ---------- progress bar on the tab header ----------

    private startProgress(tab: any, state: TabState): void {
        this.stopProgress(tab, state);
        const holder = state.holder;
        if (!holder?.timeoutMs || !this.settings.showIndicators || typeof tab.setProgress !== 'function') {
            return;
        }
        const tick = () => {
            if (!state.holder) {
                return;
            }
            const fraction = (Date.now() - state.holder.since) / (state.holder.timeoutMs || 1);
            // The tab header draws the value as a percentage (Tabby's own output detection passes 0-100).
            // Tabby drops a value that has not changed for 5 s; it keeps moving here.
            tab.setProgress(Math.round(Math.max(2, Math.min(99, fraction * 100)) * 10) / 10);
        };
        tick();
        state.progressTimer = setInterval(tick, 1000);
    }

    private stopProgress(tab: any, state: TabState): void {
        if (state.progressTimer) {
            clearInterval(state.progressTimer);
            state.progressTimer = undefined;
            try {
                tab.setProgress?.(null);
            } catch {
                // Tab already gone
            }
        }
    }

    // ---------- input lock ----------

    private lockInput(tab: any, state: TabState): void {
        if (state.patchedSendInput || typeof tab?.sendInput !== 'function') {
            return;
        }
        const hadOwn = Object.prototype.hasOwnProperty.call(tab, 'sendInput');
        const previous = tab.sendInput;
        state.patchedSendInput = { previousOwn: hadOwn ? previous : undefined };
        tab.sendInput = (data: any) => {
            if (this.mcpWriting || !state.holder || state.holder.takenOver) {
                return previous.call(tab, data);
            }
            state.overlay?.nudge();
        };
    }

    private unlockInput(tab: any, state: TabState): void {
        const patched = state.patchedSendInput;
        if (!patched) {
            return;
        }
        state.patchedSendInput = undefined;
        if (patched.previousOwn) {
            tab.sendInput = patched.previousOwn;
        } else {
            delete tab.sendInput;
        }
    }

    // ---------- overlay, badge, timers ----------

    private update(tab?: any): void {
        if (tab) {
            this.render(tab);
        }
        this.updateBadge();
        this.updateTicker();
        this.changed$.next();
    }

    private render(tab: any): void {
        const state = this.states.get(tab);
        if (!state) {
            return;
        }
        const host: HTMLElement | undefined = tab?.element?.nativeElement;
        const { chip, frame } = this.settings;
        const current = this.levelOf(tab, state);
        const level = current === 'busy' || chip === 'always' ? current : 'none';
        const opener = this.openedBy(tab);
        if (!host || level === 'none' || !this.settings.showIndicators) {
            state.overlay?.destroy();
            state.overlay = undefined;
            return;
        }
        if (!state.overlay) {
            state.overlay = new ActivityOverlay(host, {
                stop: () => this.stopHolder(tab),
                takeOver: () => this.takeOver(tab)
            });
        }
        const t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
        const now = Date.now();
        if (level === 'busy') {
            const holder = state.holder!;
            const elapsed = formatDuration(now - holder.since);
            state.overlay.render({
                level,
                color: clientColor(holder.client),
                textColor: clientTextColor(holder.client),
                hideFrame: !frame,
                hideChip: chip === 'never',
                label: `${clientDisplayName(holder.client)} · ${holder.tool} · ${elapsed}`,
                tooltip: t('mcp.activity.busyTooltip', { client: nameOf(holder.client), tool: holder.tool, time: elapsed }),
                locked: !!state.patchedSendInput && !holder.takenOver,
                stopLabel: holder.onStop ? t('mcp.activity.stop') : undefined,
                takeOverLabel: t('mcp.activity.takeOver')
            });
        } else if (level === 'recent') {
            const used = state.lastUsed!;
            state.overlay.render({
                level,
                color: clientColor(used.client),
                label: clientDisplayName(used.client),
                tooltip: t('mcp.activity.recentTooltip', { client: nameOf(used.client), tool: used.tool, time: formatDuration(now - used.at) }),
                locked: false
            });
        } else if (level === 'blocked') {
            state.overlay.render({ level, label: 'AI', tooltip: t('mcp.access.blockedTooltip'), locked: false });
        } else {
            state.overlay.render({
                level,
                color: opener && clientColor(opener),
                label: opener ? clientDisplayName(opener) : 'AI',
                tooltip: opener
                    ? t('mcp.activity.openedTooltip', { client: nameOf(opener) })
                    : t('mcp.access.allowedTooltip'),
                locked: false
            });
        }
    }

    private levelOf(tab: any, state: TabState): OverlayLevel {
        if (state.holder) {
            return 'busy';
        }
        if (state.accessMarker === 'blocked') {
            return 'blocked';
        }
        if (state.lastUsed && Date.now() - state.lastUsed.at < this.settings.recentSeconds * 1000) {
            return 'recent';
        }
        return this.openedBy(tab) || state.accessMarker === 'allowed' ? 'opened' : 'none';
    }

    private stopHolder(tab: any): void {
        const holder = this.states.get(tab)?.holder;
        if (holder?.onStop) {
            this.logger.info(`[Activity] Stopped by the user: ${nameOf(holder.client)} ${holder.tool}`);
            holder.onStop();
        }
    }

    private takeOver(tab: any): void {
        const state = this.states.get(tab);
        if (state?.holder) {
            state.holder.takenOver = true;
            this.render(tab);
        }
    }

    /** Re-render elapsed times every second while anything is busy or recently used. */
    private updateTicker(): void {
        const needed = Array.from(this.states.values()).some(state =>
            state.holder || (state.lastUsed && Date.now() - state.lastUsed.at < this.settings.recentSeconds * 1000 + 1000));
        if (needed && !this.ticker) {
            this.ticker = setInterval(() => {
                for (const tab of this.states.keys()) {
                    this.render(tab);
                }
                this.updateBadge();
                this.updateTicker();
                this.changed$.next();
            }, 1000);
        } else if (!needed && this.ticker) {
            clearInterval(this.ticker);
            this.ticker = undefined;
        }
    }

    private updateBadge(): void {
        const count = this.busyCount();
        const text = this.settings.dockBadge && count > 0 ? String(count) : '';
        if (text === this.lastBadge) {
            return;
        }
        this.lastBadge = text;
        try {
            let electron: any;
            try {
                electron = require('@electron/remote');
            } catch {
                electron = require('electron');
            }
            const app = electron?.app;
            if (process.platform === 'darwin' && app?.dock?.setBadge) {
                app.dock.setBadge(text);
            } else if (process.platform === 'linux' && typeof app?.setBadgeCount === 'function') {
                app.setBadgeCount(text ? count : 0);
            }
        } catch (error) {
            this.logger.debug('Could not update the Dock badge:', error);
        }
    }
}

function formatDuration(ms: number): string {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    if (seconds < 60) {
        return `${seconds}s`;
    }
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) {
        return `${minutes}m ${seconds % 60}s`;
    }
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
