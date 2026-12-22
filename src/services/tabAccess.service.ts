import { Injectable, Injector } from '@angular/core';
import { AppService, ConfigService, SplitTabComponent, TabRecoveryService } from 'tabby-core';
import { BaseTerminalTabComponent } from 'tabby-terminal';
import { Subject } from 'rxjs';
import { ActivityClient, McpActivityService, OPENED_BY_KEY } from './mcpActivity.service';
import { McpLoggerService } from './mcpLogger.service';
import { clientKind } from '../utils/clientIdentity';
import { AccessRule, AccessSubject, TabAccess, decideAccess, describeSubject, ruleApplies } from '../utils/accessRules';

/** all: every terminal unless blocked; allowed: only terminals the user allowed or an AI client opened */
export type TabAccessMode = 'all' | 'allowed';

/** Set on the tab instance and carried through Tabby's recovery token. */
const ACCESS_KEY = 'mcpAccess';
/** Name an AI client gave to the tab: shown like a name by the user, but no match for access rules. */
export const AI_TITLE_KEY = 'mcpTitle';

/** Thrown when a tool targets a terminal the user keeps from AI clients; BaseToolCategory turns it into a result. */
export class TabAccessError extends Error {
    constructor(
        message = 'The user has not allowed AI clients to use this terminal.',
        private hint = 'Ask the user to allow it in Tabby: right-click the tab → AI (MCP). Do not retry before that.'
    ) {
        super(message);
        this.name = 'TabAccessError';
        Object.setPrototypeOf(this, TabAccessError.prototype);
    }

    toResponse(): any {
        return {
            content: [{
                type: 'text',
                text: JSON.stringify({ success: false, accessDenied: true, error: this.message, hint: this.hint })
            }]
        };
    }
}

/**
 * Which terminals AI clients may see and use (Issue #22).
 * Order: the terminal's own setting > rules > opened by an AI client > mode.
 */
@Injectable({ providedIn: 'root' })
export class McpTabAccessService {
    /** Access settings or the set of open tabs changed. */
    readonly changed$ = new Subject<void>();
    private started = false;
    /** Keeps name and number of a client ("claude-code #2") after a restart. */
    private rememberClient: (client: ActivityClient) => void = () => undefined;
    private isConnected: (sessionId: string) => boolean = () => false;

    constructor(
        private app: AppService,
        private config: ConfigService,
        private injector: Injector,
        private activity: McpActivityService,
        private logger: McpLoggerService
    ) { }

    /**
     * Called once from the module constructor, before Tabby restores its tabs.
     * `isConnected` tells whether the client of an MCP session is still there.
     */
    start(isConnected?: (sessionId: string) => boolean, rememberClient?: (client: ActivityClient) => void): void {
        if (this.started) {
            return;
        }
        this.started = true;
        this.isConnected = isConnected ?? this.isConnected;
        this.rememberClient = rememberClient ?? this.rememberClient;
        this.persistWithTabs();
        this.app.tabsChanged$.subscribe(() => this.refresh());
        this.app.tabOpened$.subscribe((tab: any) => {
            this.refresh();
            // Panes of a restored split appear only after its view is ready.
            tab?.initialized$?.subscribe?.({ complete: () => this.refresh() });
            // Rules can match a name given by the user; program-set titles do not matter.
            let name = tab?.customTitle;
            tab?.titleChange$?.subscribe?.(() => {
                if (tab.customTitle !== name) {
                    name = tab.customTitle;
                    this.refresh();
                }
            });
        });
        this.config.changed$.subscribe(() => this.refresh());
    }

    // ---------- settings ----------

    get mode(): TabAccessMode {
        return this.config.store?.mcp?.tabAccess?.mode === 'allowed' ? 'allowed' : 'all';
    }

    /** Terminals opened by one AI client are off limits for the others. */
    get separateClients(): boolean {
        return this.config.store?.mcp?.tabAccess?.separateClients === true;
    }

    get rules(): AccessRule[] {
        const rules = this.config.store?.mcp?.tabAccess?.rules;
        return Array.isArray(rules) ? rules : [];
    }

    /** What the rules say about a profile; undefined when none applies. */
    profileAccess(profile: any, rules = this.rules): TabAccess | undefined {
        return rules.length ? decideAccess(rules, this.subjectOf(profile)) : undefined;
    }

    /** Whether terminals of this profile are accessible unless set otherwise on the terminal. */
    isProfileAllowed(profile: any, rules = this.rules): boolean {
        const access = this.profileAccess(profile, rules);
        return access ? access === 'allow' : this.mode === 'all';
    }

    private subjectOf(profile: any, givenNames?: string[]): AccessSubject {
        const store = this.config.store;
        const current = profile?.id ? (store?.profiles || []).find((candidate: any) => candidate.id === profile.id) : undefined;
        return describeSubject([profile, current], store?.groups || [], givenNames);
    }

    /** Names the user gave to the terminal or, more often, to the tab around it. */
    private givenNames(terminal: any): string[] {
        const parent: any = terminal && this.app.getParentTab(terminal);
        return [terminal, parent].filter(tab => tab?.customTitle && tab.customTitle !== tab[AI_TITLE_KEY]).map(tab => tab.customTitle);
    }

    // ---------- checks ----------

    /**
     * May this AI client use the terminal (pane)? `null`: as far as the user's settings go, without
     * asking which client (for menus and the settings page).
     */
    canAccess(terminal: any, client: ActivityClient | null): boolean {
        const opener = this.activity.openedBy(terminal);
        return this.evaluate(terminal?.[ACCESS_KEY], terminal?.profile, this.givenNames(terminal), !!opener)
            && !this.isPrivate(terminal?.[ACCESS_KEY], opener, client);
    }

    /** Opened by another AI client while clients are kept apart, and not shared by the user. */
    private isPrivate(own: TabAccess | undefined, opener: ActivityClient | undefined, client: ActivityClient | null): boolean {
        return this.separateClients && !!client && !!opener && own !== 'allow' && !this.isSameClient(opener, client);
    }

    /**
     * The same MCP session, or a client of the same kind after the opener has gone (restarted CLI).
     * Another window of the same program is another client as long as the first one is connected.
     */
    private isSameClient(opener: ActivityClient, client: ActivityClient): boolean {
        return opener.sessionId === client.sessionId
            || (clientKind(opener.name) === clientKind(client.name) && !this.isConnected(opener.sessionId));
    }

    openerOf(terminal: any): ActivityClient | undefined {
        return this.activity.openedBy(terminal);
    }

    /** Whether this client opened every terminal of the tab. */
    isOwnTab(tab: any, client: ActivityClient): boolean {
        const terminals = this.terminalsOf(tab);
        return terminals.length > 0 && terminals.every(terminal => {
            const opener = this.activity.openedBy(terminal);
            return !!opener && this.isSameClient(opener, client);
        });
    }

    /** May AI clients act on this top-level tab? Every pane has to be accessible. */
    canAccessTab(tab: any, client: ActivityClient | null): boolean {
        const terminals = this.terminalsOf(tab);
        if (terminals.length) {
            return terminals.every(terminal => this.canAccess(terminal, client));
        }
        const restored = tab instanceof SplitTabComponent ? recoveredTerminals((tab as any)._recoveredState) : [];
        if (restored.length) {
            return restored.every(token =>
                this.evaluate(token[ACCESS_KEY], token.profile, this.givenNames(tab).concat(token.tabCustomTitle || []), !!token[OPENED_BY_KEY])
                && !this.isPrivate(token[ACCESS_KEY], token[OPENED_BY_KEY], client));
        }
        return this.mode === 'all';
    }

    assertAccess(terminal: any, client: ActivityClient): void {
        if (!this.canAccess(terminal, client)) {
            throw this.denied([terminal]);
        }
    }

    assertTabAccess(tab: any, client: ActivityClient): void {
        if (!this.canAccessTab(tab, client)) {
            throw this.denied(this.terminalsOf(tab));
        }
    }

    /** Error for terminals this client may not use, telling the two reasons apart. */
    denied(terminals: any[]): TabAccessError {
        return terminals.length && terminals.every(terminal => this.canAccess(terminal, null))
            ? new TabAccessError(
                'This terminal was opened by another AI client, and the user keeps AI clients apart.',
                'Open your own terminal with open_profile. The user can share this one: right-click the tab → AI (MCP).')
            : new TabAccessError();
    }

    assertProfile(profile: any): void {
        if (this.profileAccess(profile) === 'block') {
            throw new TabAccessError(
                'The user has blocked AI clients from using this profile.',
                'The user can change this in Tabby: Settings → MCP → Approvals.'
            );
        }
    }

    /** Terminals of a tab: itself, or the panes of a split. */
    terminalsOf(tab: any): any[] {
        const candidates = tab instanceof SplitTabComponent ? tab.getAllTabs() : [tab];
        return candidates.filter((candidate: any) => candidate instanceof BaseTerminalTabComponent);
    }

    openTerminals(): any[] {
        return this.app.tabs.reduce((all: any[], tab: any) => all.concat(this.terminalsOf(tab)), []);
    }

    // ---------- changes made by the user ----------

    /** Stored on the terminal only when it differs from what would apply anyway. */
    setTerminalAccess(terminals: any[], allowed: boolean): void {
        for (const terminal of terminals) {
            const inherited = this.evaluate(undefined, terminal.profile, this.givenNames(terminal), !!this.activity.openedBy(terminal));
            this.store(terminal, inherited === allowed ? undefined : allowed ? 'allow' : 'block');
        }
        this.refresh();
    }

    /** Let every AI client use terminals that one of them opened, although clients are kept apart. */
    shareTerminals(terminals: any[], shared: boolean): void {
        terminals.forEach(terminal => this.store(terminal, shared ? 'allow' : undefined));
        this.refresh();
    }

    isShared(terminal: any): boolean {
        return terminal[ACCESS_KEY] === 'allow';
    }

    /** Allow or block all terminals of a profile; keeps no rule when the other rules and the mode agree. */
    async setProfileAllowed(profile: { id: string; name: string }, allowed: boolean): Promise<void> {
        const others = this.rules.filter(rule => !(rule.kind === 'profile' && rule.value === profile.id));
        await this.setRules(this.isProfileAllowed(profile, others) === allowed
            ? others
            : [...others, { kind: 'profile', value: profile.id, name: profile.name, access: allowed ? 'allow' : 'block' }]);
    }

    /**
     * Save the rules. A new or changed "block" rule also applies to open terminals that were allowed
     * one by one; an "allow" rule never lifts a block set on a terminal.
     */
    async setRules(rules: AccessRule[]): Promise<void> {
        const before = new Set(this.rules.map(ruleKey));
        const added = rules.filter(rule => rule.access === 'block' && !before.has(ruleKey(rule)));
        this.config.store.mcp.tabAccess.rules = rules.map(rule => ({ ...rule }));
        for (const terminal of this.openTerminals()) {
            if (terminal[ACCESS_KEY] === 'allow') {
                const subject = this.subjectOf(terminal.profile, this.givenNames(terminal));
                if (added.some(rule => ruleApplies(rule, subject)) && decideAccess(rules, subject) === 'block') {
                    this.store(terminal, undefined);
                }
            }
        }
        // Takes effect now, not only once the file is written.
        this.refresh();
        await this.config.save();
    }

    refresh(): void {
        const mode = this.mode;
        for (const terminal of this.openTerminals()) {
            const opener = this.activity.openedBy(terminal);
            if (opener) {
                this.rememberClient(opener);
            }
            const allowed = this.canAccess(terminal, null);
            const blocked = !allowed && (mode === 'all'
                || terminal[ACCESS_KEY] === 'block'
                || this.ruleAccess(terminal.profile, this.givenNames(terminal)) === 'block');
            this.activity.setAccessMarker(terminal, blocked ? 'blocked' : allowed && mode === 'allowed' ? 'allowed' : undefined);
        }
        this.changed$.next();
    }

    private ruleAccess(profile: any, givenNames?: string[]): TabAccess | undefined {
        return this.rules.length ? decideAccess(this.rules, this.subjectOf(profile, givenNames)) : undefined;
    }

    private evaluate(own: TabAccess | undefined, profile: any, givenNames: string[], openedByAi: boolean): boolean {
        const explicit = own === 'allow' || own === 'block' ? own : this.ruleAccess(profile, givenNames);
        if (explicit) {
            return explicit === 'allow';
        }
        return openedByAi || this.mode === 'all';
    }

    private store(terminal: any, access: TabAccess | undefined): void {
        if (terminal[ACCESS_KEY] === access) {
            return;
        }
        terminal[ACCESS_KEY] = access;
        // Save the tab state soon instead of at the next periodic save.
        terminal.recoveryStateChangedHint?.next?.();
        this.app.getParentTab(terminal)?.['recoveryStateChangedHint']?.next?.();
    }

    /**
     * Keep the setting when Tabby restores, duplicates, splits or reopens a tab. All of these go
     * through TabRecoveryService; without this a blocked terminal would be open to AI after a restart.
     */
    private persistWithTabs(): void {
        let recovery: any;
        try {
            recovery = this.injector.get(TabRecoveryService as any, null);
        } catch {
            recovery = null;
        }
        if (typeof recovery?.getFullRecoveryToken !== 'function' || typeof recovery?.recoverTab !== 'function') {
            this.logger.warn('[Access] This Tabby version does not support keeping AI access settings with restored tabs');
            return;
        }
        const getToken = recovery.getFullRecoveryToken;
        recovery.getFullRecoveryToken = async function (tab: any, ...rest: any[]) {
            const token = await getToken.call(this, tab, ...rest);
            if (token && tab?.[ACCESS_KEY]) {
                token[ACCESS_KEY] = tab[ACCESS_KEY];
            }
            // Only when the tab itself is saved: a copy the user makes was not opened by AI
            if (token && rest[0]?.includeState && tab?.[OPENED_BY_KEY]) {
                token[OPENED_BY_KEY] = tab[OPENED_BY_KEY];
            }
            if (token && tab?.[AI_TITLE_KEY]) {
                token[AI_TITLE_KEY] = tab[AI_TITLE_KEY];
            }
            return token;
        };
        const recoverTab = recovery.recoverTab;
        recovery.recoverTab = async function (token: any, ...rest: any[]) {
            const params = await recoverTab.call(this, token, ...rest);
            for (const key of [ACCESS_KEY, OPENED_BY_KEY, AI_TITLE_KEY]) {
                if (params && token?.[key]) {
                    params.inputs = { ...params.inputs, [key]: token[key] };
                }
            }
            return params;
        };
    }
}

function ruleKey(rule: AccessRule): string {
    return JSON.stringify([rule.kind, rule.value, rule.access]);
}

/** Terminal tokens of a restored split whose panes do not exist yet. */
function recoveredTerminals(state: any): any[] {
    return (Array.isArray(state?.children) ? state.children : []).reduce((all: any[], child: any) =>
        all.concat(child?.type === 'app:split-tab' ? recoveredTerminals(child) : child ? [child] : []), []);
}
