import { Injectable } from '@angular/core';
import { AppService, BaseTabComponent, ConfigService, SplitTabComponent } from 'tabby-core';
import { BaseTerminalTabComponent, XTermFrontend } from 'tabby-terminal';
import { SerializeAddon } from '@xterm/addon-serialize';
import stripAnsi from 'strip-ansi';
import { BehaviorSubject, Subscription, ReplaySubject } from 'rxjs';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { BaseToolCategory } from './base-tool-category';
import { McpLoggerService } from '../services/mcpLogger.service';
import { DialogService } from '../services/dialog.service';
import { ActivityClient, ActivityLease, McpActivityService } from '../services/mcpActivity.service';
import { McpTabAccessService } from '../services/tabAccess.service';
import { clientDisplayName } from '../utils/clientIdentity';
import { McpTool, ActiveCommand, CommandResult, EnhancedTerminalSession, SessionLocator } from '../types/types';
import {
    ExecMode, ExecRule, LineEndingSetting, ShellOverride, TemplateEscape, TimeoutAction, SHELL_OVERRIDES, LINE_ENDINGS,
    WRAPPER_REJECT_IDLE_MS, buildBuiltinWrapper, buildPosixWrapper, buildTemplateLines, clampIdleMs,
    classifyPromptLine, compilePromptPattern, containsCommandFinishedMark, extractMarkedOutput, extractRawOutput,
    findEndMarker, findMatchingRule, findPrintedStartMarker, isPagerLine, isPosixMode, isPromptReturned,
    isEchoLine, isPowerShellParseError, LearnedMode, lastNonEmptyLine, lineEndingFor, normalizeTerminalText, parseSemanticCommand, resolveAutoMode,
    resolveTimeoutAction, splitLines, supportsInterrupt, tailLines, trimTrailingEmptyLines, validateTemplate
} from './execDrivers';

/** How exec_command will run a command in a given session (Issue #18) */
interface ExecPlan {
    mode: ExecMode;
    reason: string;
    lineEnding: string;
    idleMs: number;
    promptRegex?: RegExp;
    template?: string;
    escape?: TemplateEscape;
    /** Prompt line auto detection looked at (diagnostics) */
    promptLine?: string;
    auto: boolean;
}

/** Prompt-return context captured right before a command is sent */
interface PromptContext {
    before: string;
    learnedPrompt: string;
    idleMs: number;
    promptRegex?: RegExp;
}

function hasLocator(locator: SessionLocator): boolean {
    return Boolean(locator.sessionId || locator.tabIndex !== undefined || locator.title || locator.profileName);
}

/**
 * Terminal session with stable ID for tracking
 * Enhanced to support split pane identification
 */
export interface TerminalSessionWithTab {
    sessionId: string;        // Stable UUID (unique per pane)
    tabIndex: number;         // Global index across all panes
    tabParent: BaseTabComponent;  // The actual tab (may be SplitTabComponent)
    tab: BaseTerminalTabComponent;  // The terminal component

    // Split pane information
    isSplit: boolean;         // Is this pane inside a SplitTabComponent?
    splitTabIndex?: number;   // Index of the parent SplitTabComponent in app.tabs
    paneIndex?: number;       // Index within the SplitTabComponent (0, 1, 2, ...)
    totalPanes?: number;      // Total panes in the split
    isFocusedPane?: boolean;  // Is this the focused pane in the split?
}

/**
 * Terminal Tools Category - Commands for terminal control
 * Enhanced with stable session IDs and flexible session targeting
 */
@Injectable({ providedIn: 'root' })
export class TerminalToolCategory extends BaseToolCategory {
    name = 'terminal';

    // Session registry for stable IDs (UUID per tab)
    private tabToSessionId = new WeakMap<BaseTerminalTabComponent, string>();

    // Active commands tracked by sessionId
    private _activeCommands = new Map<string, ActiveCommand>();
    private _activeCommandsSubject = new BehaviorSubject<Map<string, ActiveCommand>>(new Map());

    // Shell type cache per session (avoids repeated detection)
    private shellTypeCache = new Map<string, 'bash' | 'zsh' | 'fish' | 'sh'>();

    // Modes learned from earlier commands at a given prompt (Issue #18)
    private learnedModes = new Map<string, { prompt: string; mode: LearnedMode }>();

    // Sessions whose shell reported a command-finished semantic mark (OSC 133/633 D)
    private osc133Sessions = new Set<string>();

    public readonly activeCommands$ = this._activeCommandsSubject.asObservable();

    constructor(
        private app: AppService,
        logger: McpLoggerService,
        private config: ConfigService,
        private dialogService: DialogService,
        private activity: McpActivityService,
        private access: McpTabAccessService
    ) {
        super(logger);
        this.initializeTools();
    }

    /**
     * Initialize all terminal tools
     */
    private initializeTools(): void {
        this.registerTool(this.createGetSessionListTool());
        this.registerTool(this.createExecCommandTool());
        this.registerTool(this.createSendInputTool());
        this.registerTool(this.createSubmitKeyboardInteractiveResponseTool());
        this.registerTool(this.createReconnectSessionTool());
        this.registerTool(this.createGetTerminalBufferTool());
        this.registerTool(this.createAbortCommandTool());
        this.registerTool(this.createGetCommandStatusTool());
        this.registerTool(this.createFocusPaneTool());
        this.registerTool(this.createGetSessionEnvironmentTool());

        this.logger.info('Terminal tools initialized');
    }

    /**
     * Get or create a stable session ID for a tab
     * Made public for cross-category access (e.g., from TabManagementToolCategory)
     */
    public getOrCreateSessionId(tab: BaseTerminalTabComponent): string {
        let sessionId = this.tabToSessionId.get(tab);
        if (!sessionId) {
            sessionId = randomUUID();
            this.tabToSessionId.set(tab, sessionId);
        }
        return sessionId;
    }

    /**
     * Detect shell type from terminal session info
     * Used to generate shell-compatible command wrappers
     * 
     * Detection priority:
     * 1. Cached result (if previously detected)
     * 2. Terminal buffer analysis (most accurate for active sessions)
     * 3. Profile type/name hints
     * 4. Terminal title hints
     * 5. Default to 'sh' (POSIX fallback)
     */
    private detectShellType(session: TerminalSessionWithTab): 'bash' | 'zsh' | 'fish' | 'sh' {
        // Step 1: Check cache first
        const cached = this.shellTypeCache.get(session.sessionId);
        if (cached) {
            this.logger.debug(`Shell type from cache: ${cached} for session ${session.sessionId}`);
            return cached;
        }

        const tabAny = session.tab as any;

        // Step 2: Analyze terminal buffer for shell-specific patterns
        // This is the most reliable method for connected sessions
        try {
            const buffer = this.getTerminalBufferText(session);
            if (buffer && buffer.length > 0) {
                // Fish-specific patterns
                // - Welcome message: "Welcome to fish"
                // - Error message when using $?: "fish: $? is not the exit status"
                // - Fish version info: "fish, version X.Y.Z"
                // - Fish default prompts: ❯, ⏎, or specific fish greeting
                const fishBufferPatterns = [
                    /Welcome to fish/i,
                    /fish:.*\$\? is not the exit status/i,
                    /fish,?\s*version/i,
                    /In fish, please use \$status/i,
                    /❯\s*$/m,  // Fish default prompt character
                ];

                for (const pattern of fishBufferPatterns) {
                    if (pattern.test(buffer)) {
                        this.logger.info(`Detected fish shell from buffer pattern: ${pattern}`);
                        this.shellTypeCache.set(session.sessionId, 'fish');
                        return 'fish';
                    }
                }

                // Bash-specific patterns
                const bashBufferPatterns = [
                    /bash.*version/i,
                    /GNU bash/i,
                ];
                for (const pattern of bashBufferPatterns) {
                    if (pattern.test(buffer)) {
                        this.logger.info(`Detected bash shell from buffer pattern`);
                        this.shellTypeCache.set(session.sessionId, 'bash');
                        return 'bash';
                    }
                }

                // Zsh-specific patterns
                const zshBufferPatterns = [
                    /zsh.*version/i,
                    /oh-my-zsh/i,
                ];
                for (const pattern of zshBufferPatterns) {
                    if (pattern.test(buffer)) {
                        this.logger.info(`Detected zsh shell from buffer pattern`);
                        this.shellTypeCache.set(session.sessionId, 'zsh');
                        return 'zsh';
                    }
                }
            }
        } catch (e) {
            this.logger.debug(`Buffer analysis failed, falling back to profile/title hints`);
        }

        // Step 3: Check profile info (fallback)
        const profileName = tabAny.profile?.name || '';
        const profileType = tabAny.profile?.type || '';
        const profileOptions = tabAny.profile?.options || {};
        const shellPath = profileOptions.shell || profileOptions.command || '';
        const allProfileText = `${profileName} ${profileType} ${shellPath}`.toLowerCase();

        const fishPatterns = [/\bfish\b/i, /fish$/i];
        const zshPatterns = [/\bzsh\b/i, /zsh$/i];
        const bashPatterns = [/\bbash\b/i, /bash$/i];

        if (fishPatterns.some(p => p.test(allProfileText))) {
            this.logger.debug(`Detected fish shell from profile: ${profileName}`);
            this.shellTypeCache.set(session.sessionId, 'fish');
            return 'fish';
        }
        if (zshPatterns.some(p => p.test(allProfileText))) {
            this.logger.debug(`Detected zsh shell from profile: ${profileName}`);
            this.shellTypeCache.set(session.sessionId, 'zsh');
            return 'zsh';
        }
        if (bashPatterns.some(p => p.test(allProfileText))) {
            this.logger.debug(`Detected bash shell from profile: ${profileName}`);
            this.shellTypeCache.set(session.sessionId, 'bash');
            return 'bash';
        }

        // Step 4: Check terminal title (last resort)
        const title = session.tab.title || '';
        if (fishPatterns.some(p => p.test(title))) {
            this.logger.debug(`Detected fish shell from title: ${title}`);
            this.shellTypeCache.set(session.sessionId, 'fish');
            return 'fish';
        }
        if (zshPatterns.some(p => p.test(title))) {
            this.logger.debug(`Detected zsh shell from title: ${title}`);
            this.shellTypeCache.set(session.sessionId, 'zsh');
            return 'zsh';
        }
        if (bashPatterns.some(p => p.test(title))) {
            this.logger.debug(`Detected bash shell from title: ${title}`);
            this.shellTypeCache.set(session.sessionId, 'bash');
            return 'bash';
        }

        // Step 5: Default to 'sh' (POSIX compatible - safest fallback)
        this.logger.debug(`Shell type unknown, defaulting to sh (POSIX) for session ${session.sessionId}`);
        // Don't cache unknown - allow re-detection on next command
        return 'sh';
    }



    /**
     * Generate shell-compatible wrapped command for output capture
     * 
     * CRITICAL: Commands are wrapped in `eval` to ensure that syntax errors
     * in the user command do NOT prevent the end marker from being printed.
     * Without eval, a syntax error causes the shell to reject the entire line,
     * including our end marker, causing the MCP server to hang until timeout.
     * 
     * Different shells use different syntax:
     * - bash/zsh/sh: eval '...' with single-quote escaping, $? for exit code
     * - fish: eval "..." with backslash escaping, $status for exit code
     */
    private getWrappedCommand(
        command: string,
        startMarker: string,
        endMarker: string,
        shellType: 'bash' | 'zsh' | 'fish' | 'sh'
    ): string {
        return buildPosixWrapper(command, startMarker, endMarker, shellType);
    }

    /**
     * Find session by flexible locator
     * Priority: sessionId > tabIndex > title > profileName
     * If no locator is provided, returns the currently active/focused session
     * Throws TabAccessError when only terminals the user keeps from AI clients match.
     */
    public findSessionByLocator(locator: SessionLocator, client: ActivityClient): TerminalSessionWithTab | null {
        const all = this.findTerminalSessions();
        // An exact id or index must not fall through to another terminal
        const exact = all.find(s => s.sessionId === locator.sessionId)
            ?? (locator.tabIndex !== undefined ? all.find(s => s.tabIndex === locator.tabIndex) : undefined)
            ?? (hasLocator(locator) ? undefined : this.activeSession(all));
        if (exact) {
            this.access.assertAccess(exact.tab, client);
        }
        const found = this.matchSession(all.filter(s => this.access.canAccess(s.tab, client)), locator);
        const other = found ? null : this.matchSession(all, locator);
        if (other) {
            throw this.access.denied([other.tab]);
        }
        return found;
    }

    /** Terminal the user is looking at; undefined when the active tab is not a terminal. */
    private activeSession(sessions: TerminalSessionWithTab[]): TerminalSessionWithTab | undefined {
        return sessions.find(s => s.tabParent === this.app.activeTab && (!s.isSplit || s.isFocusedPane === true));
    }

    private matchSession(sessions: TerminalSessionWithTab[], locator: SessionLocator): TerminalSessionWithTab | null {

        // If no locator parameters provided, return the currently active session
        if (!hasLocator(locator)) {
            // Tabby wraps every tab in a split, so each tab has a focused pane: look at the active tab first
            return this.activeSession(sessions)
                ?? sessions.find(s => s.isFocusedPane === true)
                ?? sessions[0]
                ?? null;
        }

        // Priority 1: sessionId (stable, recommended)
        if (locator.sessionId) {
            const found = sessions.find(s => s.sessionId === locator.sessionId);
            if (found) return found;
        }

        // Priority 2: tabIndex (legacy, may change)
        if (locator.tabIndex !== undefined) {
            const found = sessions.find(s => s.tabIndex === locator.tabIndex);
            if (found) return found;
        }

        // Priority 3: title (partial, case-insensitive)
        if (locator.title) {
            const titleLower = locator.title.toLowerCase();
            const found = sessions.find(s =>
                s.tab.title?.toLowerCase().includes(titleLower)
            );
            if (found) return found;
        }

        // Priority 4: profileName (partial, case-insensitive)
        if (locator.profileName) {
            const nameLower = locator.profileName.toLowerCase();
            const found = sessions.find(s => {
                const profile = (s.tab as any).profile;
                return profile?.name?.toLowerCase().includes(nameLower);
            });
            if (found) return found;
        }

        return null;
    }

    /** Who asks for approval and for which terminal, as the tab bar shows them. */
    private describeRequest(context: any, session: TerminalSessionWithTab): string {
        const given = this.app.getParentTab(session.tab)?.customTitle || session.tab.customTitle;
        return `${clientDisplayName(McpActivityService.clientOf(context))} · ${given || session.tab.title || `Terminal ${session.tabIndex}`}`;
    }

    private getKeyboardInteractivePrompt(session: TerminalSessionWithTab): any | null {
        return (session.tab as any).activeKIPrompt ?? null;
    }

    private describeKeyboardInteractivePrompt(prompt: any): any | undefined {
        if (!prompt) {
            return undefined;
        }

        return {
            name: prompt.name ?? '',
            instruction: prompt.instruction ?? '',
            prompts: Array.isArray(prompt.prompts)
                ? prompt.prompts.map((entry: any, index: number) => {
                    // Current Tabby uses strings; older releases exposed prompt objects.
                    const text = typeof entry === 'string'
                        ? entry
                        : String(entry?.prompt ?? '');
                    return {
                        index,
                        prompt: text,
                        echo: typeof entry === 'object' && entry !== null
                            ? entry.echo !== false
                            : true,
                        isPassword: /password/i.test(text)
                    };
                })
                : [],
            responseCount: Array.isArray(prompt.responses) ? prompt.responses.length : 0
        };
    }

    /**
     * Tool: Get list of terminal sessions with enhanced metadata
     * Now includes detailed split pane information
     */
    private createGetSessionListTool(): McpTool {
        return {
            name: 'get_session_list',
            description: `Get list of all terminal sessions with stable IDs and metadata.
Use sessionId (stable UUID) for reliable session targeting.

Session status fields:
- sshConnected: true if SSH connection is active
- isSessionClosed: true if the underlying shell/session has exited or closed
- reconnectOffered: true if Tabby is offering "Press any key to reconnect"
- canReconnect: true if the tab supports reconnect_session
- terminalReady: false for a tab restored at startup that has not been shown yet; Tabby has not
  started its shell/SSH connection. Show it once (select_tab), or let exec_command/send_input start it
  when "Start restored tabs in the background" is enabled.

For split panes:
- isSplit: true if this session is inside a split tab
- splitTabIndex: Index of parent tab (use for grouping panes)
- paneIndex: Position within the split (0, 1, 2, ...)
- totalPanes: Number of panes in the split
- isFocusedPane: Whether this is the currently focused pane

aiActivity (only for terminals an MCP client has used): busy {client, tool, runningForMs} while a
command runs there, lastUsedBy / lastTool / lastUsedMsAgo, openedBy, openedByYou.
Prefer terminals you opened, and never ones that are busy: other AI clients may work in the rest.

Terminals the user keeps from AI clients are not listed.`,
            schema: z.object({}),
            handler: async (_params: any, context?: any) => {
                const all = this.findTerminalSessions();
                const sessions = all.filter(s => this.access.canAccess(s.tab, McpActivityService.clientOf(context)));
                const hidden = all.length - sessions.length;
                const result = sessions.map(s => {
                    const tabAny = s.tab as any;
                    const keyboardInteractivePrompt = this.getKeyboardInteractivePrompt(s);
                    const isSessionClosed = tabAny.session ? tabAny.session.open === false : false;
                    const reconnectOffered = Boolean(tabAny.reconnectOffered);
                    const canReconnect = typeof tabAny.reconnect === 'function';
                    return {
                        sessionId: s.sessionId,
                        tabIndex: s.tabIndex,
                        title: s.tab.title || `Terminal ${s.tabIndex}`,
                        type: s.tab.constructor.name,
                        isActive: this.app.activeTab === s.tabParent,
                        hasActiveCommand: this._activeCommands.has(s.sessionId),
                        sshConnected: tabAny.sshSession?.open === true,
                        isSessionClosed,
                        reconnectOffered,
                        canReconnect,
                        terminalReady: this.isTerminalReady(s),
                        keyboardInteractivePending: Boolean(keyboardInteractivePrompt),
                        keyboardInteractivePrompt: this.describeKeyboardInteractivePrompt(keyboardInteractivePrompt),
                        profile: tabAny.profile ? {
                            id: tabAny.profile.id,
                            name: tabAny.profile.name,
                            type: tabAny.profile.type
                        } : undefined,
                        pid: tabAny.session?.pty?.pid,
                        cwd: tabAny.session?.cwd,
                        // Split pane information
                        isSplit: s.isSplit,
                        splitTabIndex: s.splitTabIndex,
                        paneIndex: s.paneIndex,
                        totalPanes: s.totalPanes,
                        isFocusedPane: s.isFocusedPane,
                        // Which AI client is using this terminal (omitted when none has)
                        aiActivity: this.activity.describe(s.tab, McpActivityService.clientOf(context))
                    };
                });

                this.logger.info(`Found ${result.length} terminal sessions`);
                return {
                    content: [
                        { type: 'text', text: JSON.stringify(result, null, 2) },
                        ...(hidden ? [{ type: 'text', text: `${hidden} more terminal(s) are not listed: the user keeps them from AI clients or from other clients than the one that opened them (right-click the tab → AI (MCP) in Tabby).` }] : [])
                    ]
                };
            }
        };
    }

    /**
     * Tool: Execute command in terminal
     * Enhanced with flexible session targeting
     */
    private createExecCommandTool(): McpTool {
        return {
            name: 'exec_command',
            description: `Execute a command in a terminal session.
Session targeting (priority order): sessionId > tabIndex > title > profileName
- sessionId: Stable UUID (recommended, use get_session_list to get IDs)
- tabIndex: Array index (legacy, may change if tabs are reordered)
- title: Match by terminal title (partial, case-insensitive)
- profileName: Match by profile name (partial, case-insensitive)

Shell handling (shell, default "auto"):
- auto: bash/zsh/sh/fish as before; PowerShell and cmd.exe prompts (local or over SSH) get native wrappers;
  devices such as RouterOS fall back to raw mode; shells that emit OSC 133 marks use them
- bash | zsh | sh | fish | powershell | cmd: force a built-in wrapper (exit code reported)
- raw: send the command as typed and wait for the prompt to return (any CLI; exitCode is null)
- osc133: rely on the shell's semantic prompt marks (OSC 133/633)
Rules in Settings → MCP → Execution can set the mode, a wrapper template, prompt pattern and line ending per tab/profile.
The result reports "mode" and "modeReason".

For interactive/paging commands (less, vim, top), set waitForOutput=false.
For long-running commands, increase timeout or use waitForOutput=false and poll with get_terminal_buffer.

Timeouts: the result reports timedOut. With onTimeout: "abort" (or the "Send Ctrl+C when a command
times out" setting) Ctrl+C is sent in shell-like modes (not raw) so the terminal is usable again,
and the result also reports abortedOnTimeout. The default leaves the command running; check it with
get_terminal_buffer or stop it with abort_command. The same choice applies when the MCP client cancels.`,
            schema: z.object({
                command: z.string().describe('Command to execute'),
                sessionId: z.string().optional().describe('Stable session ID (recommended, from get_session_list)'),
                tabIndex: z.number().optional().describe('Tab index (legacy, may change if tabs reorder)'),
                title: z.string().optional().describe('Match session by title (partial, case-insensitive)'),
                profileName: z.string().optional().describe('Match session by profile name (partial, case-insensitive)'),
                waitForOutput: z.boolean().optional().describe('Wait for command completion (default: true). Set false for interactive commands.'),
                timeout: z.number().optional().describe('Timeout in ms (default: 30000, max: 300000)'),
                shell: z.enum(SHELL_OVERRIDES as [ShellOverride, ...ShellOverride[]]).optional()
                    .describe('Execution mode (default: auto). Use raw for routers, switches and other non-shell CLIs.'),
                promptPattern: z.string().optional().describe('Regex matching the prompt line; used by raw mode to detect completion'),
                idleMs: z.number().optional().describe('Raw mode: quiet time in ms before the returned prompt counts as done (default: 1200)'),
                lineEnding: z.enum(LINE_ENDINGS as [LineEndingSetting, ...LineEndingSetting[]]).optional()
                    .describe('Enter key sent after the command (default: auto = LF for POSIX shells, CR otherwise)'),
                onTimeout: z.enum(['abort', 'leave']).optional()
                    .describe("On timeout: 'abort' sends Ctrl+C to shell-like modes; 'leave' keeps the command running (default: Settings → MCP → Execution)")
            }),
            handler: async (params: {
                command: string;
                sessionId?: string;
                tabIndex?: number;
                title?: string;
                profileName?: string;
                waitForOutput?: boolean;
                timeout?: number;
                shell?: ShellOverride;
                promptPattern?: string;
                idleMs?: number;
                lineEnding?: LineEndingSetting;
                onTimeout?: TimeoutAction;
            }, context?: { signal?: AbortSignal }) => {
                const { command, sessionId, tabIndex, title, profileName, waitForOutput = true, timeout: rawTimeout = 30000, onTimeout } = params;
                const timeout = Math.min(rawTimeout, 300000); // Max 5 minutes
                const timeoutAction = resolveTimeoutAction(
                    onTimeout,
                    this.config.store.mcp?.autoAbortOnTimeout === true
                );

                // Find session using locator
                const session = this.findSessionByLocator({ sessionId, tabIndex, title, profileName }, McpActivityService.clientOf(context));

                if (!session) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                error: 'No matching terminal session found',
                                hint: 'Use get_session_list to see available sessions with their sessionIds'
                            })
                        }]
                    };
                }

                let stopSemanticWatch: (() => void) | undefined;
                let activeCommandRef: ActiveCommand | undefined;
                let aborted = false;
                let abortSource: 'client' | 'tool' | 'user' | 'access' | undefined;
                let finished = false;
                let lease: ActivityLease | undefined;
                let runTimeout = timeout;
                const cancellation = context?.signal;
                const waitAbort = new AbortController();
                const cancelledResponse = () => abortSource === 'access' ? this.access.denied([session.tab]).toResponse() : ({
                    content: [{
                        type: 'text',
                        text: JSON.stringify({
                            success: false,
                            sessionId: session.sessionId,
                            error: 'Request cancelled by the MCP client',
                            aborted: true
                        })
                    }]
                });
                const onClientAbort = () => {
                    if (finished) return;
                    if (!abortSource) abortSource = 'client';
                    aborted = true;
                    waitAbort.abort();
                };
                // The user may withdraw access while the command waits or runs: stop reading the
                // terminal, but leave the command itself alone.
                const accessWatch = this.access.changed$.subscribe(() => {
                    if (finished || this.access.canAccess(session.tab, McpActivityService.clientOf(context))) return;
                    abortSource = 'access';
                    aborted = true;
                    waitAbort.abort();
                });
                try {
                    if (cancellation) {
                        if (cancellation.aborted) {
                            onClientAbort();
                        } else {
                            cancellation.addEventListener('abort', onClientAbort, { once: true });
                        }
                    }
                    if (aborted) {
                        return cancelledResponse();
                    }

                    // One command at a time per terminal: wait while another call (possibly another
                    // AI client) runs here instead of interleaving keystrokes and output (Issue #22).
                    const acquired = await this.activity.acquire(
                        session.tab,
                        { client: McpActivityService.clientOf(context), tool: 'exec_command', timeoutMs: waitForOutput ? timeout : undefined },
                        timeout,
                        waitAbort.signal,
                        () => {
                            if (finished) return;
                            abortSource = 'user';
                            aborted = true;
                            this.sendCtrlC(session);
                        }
                    );
                    if (!acquired.ok) {
                        if (acquired.cancelled || aborted) {
                            return cancelledResponse();
                        }
                        return {
                            content: [{
                                type: 'text', text: JSON.stringify({
                                    success: false,
                                    busy: true,
                                    sessionId: session.sessionId,
                                    heldBy: acquired.busy,
                                    error: `Another call is still running in this terminal (${acquired.busy.client}: ${acquired.busy.tool}).`,
                                    hint: 'Retry later, or use another terminal (get_session_list shows aiActivity; open_profile opens a new one).'
                                })
                            }]
                        };
                    }
                    lease = acquired.lease;
                    runTimeout = Math.max(5000, timeout - acquired.waitedMs);

                    // Check pair programming mode
                    if (this.config.store.mcp?.pairProgrammingMode?.enabled) {
                        if (this.config.store.mcp?.pairProgrammingMode?.showConfirmationDialog) {
                            const confirmed = await this.dialogService.showCommandConfirmation(command, this.describeRequest(context, session));
                            if (!confirmed) {
                                return {
                                    content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'Command rejected by user' }) }]
                                };
                            }
                        }
                    }
                    // The client may have cancelled while the approval dialog was open.
                    if (aborted) {
                        return cancelledResponse();
                    }

                    // If session is closed and supports reconnect (e.g. SSH "Press any key to reconnect"),
                    // attempt auto-reconnect before failing (Issue #14 companion)
                    const tabAny = session.tab as any;
                    if (tabAny.session && tabAny.session.open === false && typeof tabAny.reconnect === 'function') {
                        this.logger.info(`[exec_command] Session ${session.sessionId} is closed. Attempting auto-reconnect before command execution...`);
                        try {
                            await tabAny.reconnect();
                            const waitStart = Date.now();
                            while (Date.now() - waitStart < 8000) {
                                if (tabAny.session?.open === true || aborted) break;
                                await new Promise(r => setTimeout(r, 200));
                            }
                        } catch (reconnectErr: any) {
                            this.logger.warn(`[exec_command] Auto-reconnect failed: ${reconnectErr.message || reconnectErr}`);
                        }
                    }

                    // Focus terminal ONLY if background execution is disabled AND
                    // the user has not turned off auto-focus (Issue #7: focus stealing
                    // interrupts the user's typing/IME in other tabs)
                    const backgroundMode = this.config.store.mcp?.backgroundExecution?.enabled ?? false;
                    const autoFocus = this.config.store.mcp?.pairProgrammingMode?.autoFocusTerminal !== false;
                    if (!backgroundMode && autoFocus) {
                        this.app.selectTab(session.tabParent);
                        // For split panes, also focus the specific pane
                        if (session.isSplit && session.tabParent instanceof SplitTabComponent) {
                            (session.tabParent as SplitTabComponent).focus(session.tab);
                        }
                    }

                    // A restored tab starts its terminal (and SSH connection) only once it has been shown
                    const readiness = await this.ensureTerminalReady(session, !backgroundMode && autoFocus);
                    if (!readiness.ready) {
                        return { content: [{ type: 'text', text: JSON.stringify({ success: false, terminalNotReady: true, sessionId: session.sessionId, error: readiness.error, hint: readiness.hint }) }] };
                    }

                    // Decide how to run the command in this session (Issue #18)
                    const planned = this.resolveExecPlan(session, params);
                    if ('error' in planned) {
                        return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: planned.error }) }] };
                    }
                    let plan = planned;
                    const modeInfoOf = (current: ExecPlan) => ({
                        mode: current.mode,
                        modeReason: current.reason,
                        ...(current.promptLine !== undefined ? { promptLine: current.promptLine } : {}),
                        ...(readiness.woke ? { terminalStarted: readiness.woke } : {})
                    });
                    const modeInfo = modeInfoOf(plan);

                    if (aborted) {
                        return cancelledResponse();
                    }

                    // For non-waiting mode, just send the command
                    if (!waitForOutput) {
                        this.activity.send(session.tab, command + plan.lineEnding);
                        this.logger.info(`Sent command (async): ${command} in session ${session.sessionId}`);
                        return {
                            content: [{
                                type: 'text', text: JSON.stringify({
                                    success: true,
                                    sessionId: session.sessionId,
                                    message: 'Command sent (not waiting for output)',
                                    hint: 'Use get_terminal_buffer with same sessionId to check output',
                                    ...modeInfo
                                })
                            }]
                        };
                    }

                    // Track active command
                    const timestamp = Date.now();
                    const activeCommand: ActiveCommand = {
                        tabId: session.tabIndex,
                        command,
                        timestamp,
                        startMarker: `__MCP_START_${timestamp}__`,
                        endMarker: `__MCP_END_${timestamp}__`,
                        abort: () => { aborted = true; if (!abortSource) abortSource = 'tool'; }
                    };
                    activeCommandRef = activeCommand;
                    this._activeCommands.set(session.sessionId, activeCommand);
                    this._activeCommandsSubject.next(new Map(this._activeCommands));
                    stopSemanticWatch = this.watchSemanticMarks(session);

                    const startedAt = Date.now();
                    let run = await this.runPlannedCommand(session, command, plan, activeCommand, runTimeout, () => aborted);
                    let result = run.result;

                    // PowerShell rejected the cmd.exe wrapper while parsing, so nothing ran: retry once as PowerShell
                    if (result.wrapperRejected && plan.mode === 'cmd' && plan.auto && !aborted &&
                        isPowerShellParseError(result.output || '') && run.prompt.learnedPrompt) {
                        this.learnedModes.set(session.sessionId, { prompt: run.prompt.learnedPrompt, mode: 'powershell' });
                        plan = {
                            ...plan,
                            mode: 'powershell',
                            reason: `${plan.reason}; PowerShell rejected the cmd.exe wrapper before running anything, retried as powershell`
                        };
                        this.logger.warn(`[Exec] cmd.exe wrapper rejected by PowerShell in session ${session.sessionId}; retrying as powershell`);
                        const retryStamp = Date.now();
                        activeCommand.startMarker = `__MCP_START_${retryStamp}__`;
                        activeCommand.endMarker = `__MCP_END_${retryStamp}__`;
                        const remaining = Math.max(5000, runTimeout - (Date.now() - startedAt));
                        run = await this.runPlannedCommand(session, command, plan, activeCommand, remaining, () => aborted);
                        result = { ...run.result, retried: true };
                        if (result.wrapperRejected) {
                            // Not PowerShell either: never send the PowerShell wrapper to this prompt again
                            this.learnedModes.set(session.sessionId, { prompt: run.prompt.learnedPrompt, mode: 'raw' });
                        }
                    } else if (result.wrapperRejected && run.prompt.learnedPrompt) {
                        // Learn from the outcome for future auto detection
                        this.learnedModes.set(session.sessionId, { prompt: run.prompt.learnedPrompt, mode: 'raw' });
                        this.logger.warn(`[Exec] Wrapper rejected in session ${session.sessionId}; future commands at this prompt use raw mode`);
                    } else if (typeof result.exitCode === 'number' && result.exitCode !== -1 && plan.mode !== 'raw' && !plan.auto) {
                        // An explicit mode worked here: forget a stale learned mode
                        this.learnedModes.delete(session.sessionId);
                    }

                    finished = true;

                    if (abortSource === 'access') {
                        this._activeCommands.delete(session.sessionId);
                        this._activeCommandsSubject.next(new Map(this._activeCommands));
                        return cancelledResponse();
                    }

                    // The wait ended without the command finishing: free the terminal for shell-like modes.
                    // Client cancellation always stops the wait; only the Ctrl+C follows onTimeout/the setting.
                    const timedOutAbort = result.timedOut === true && timeoutAction === 'abort';
                    const cancelledByClient = result.aborted === true && abortSource === 'client'
                        && timeoutAction === 'abort';
                    if ((timedOutAbort || cancelledByClient) && supportsInterrupt(plan.mode)) {
                        const drainMs = Math.min(4000, Math.max(1500, run.prompt.idleMs * 2));
                        const stopped = await this.stopRemoteCommand(session, plan.mode, run.prompt, drainMs);
                        if (stopped && result.timedOut === true) {
                            result = {
                                ...result,
                                abortedOnTimeout: true,
                                hint: result.hint
                                    ? `${result.hint} Ctrl+C was sent to stop the command.`
                                    : 'Ctrl+C was sent to stop the command after the timeout.'
                            };
                        }
                    }

                    // Clean up active command. Delete only our own entry: a second exec_command
                    // may have registered while we were draining Ctrl+C.
                    if (activeCommandRef && this._activeCommands.get(session.sessionId) === activeCommandRef) {
                        this._activeCommands.delete(session.sessionId);
                        this._activeCommandsSubject.next(new Map(this._activeCommands));
                    }

                    if (abortSource === 'user') {
                        result = { ...result, stoppedByUser: true, hint: 'The user stopped this command from Tabby (Ctrl+C was sent).' };
                    }

                    // Add sessionId to result for reference
                    return { content: [{ type: 'text', text: JSON.stringify({ ...result, sessionId: session.sessionId, ...modeInfoOf(plan) }) }] };
                } catch (error: any) {
                    if (activeCommandRef && this._activeCommands.get(session.sessionId) === activeCommandRef) {
                        this._activeCommands.delete(session.sessionId);
                        this._activeCommandsSubject.next(new Map(this._activeCommands));
                    }

                    this.logger.error('Command execution error:', error);
                    return {
                        content: [{ type: 'text', text: JSON.stringify({ success: false, error: error.message }) }]
                    };
                } finally {
                    finished = true;
                    accessWatch.unsubscribe();
                    cancellation?.removeEventListener('abort', onClientAbort);
                    stopSemanticWatch?.();
                    lease?.release();
                }
            }
        };
    }

    /**
     * Decide how exec_command runs in this session.
     * Priority: explicit `shell` > matching rule in settings > auto detection.
     */
    private resolveExecPlan(
        session: TerminalSessionWithTab,
        params: { shell?: ShellOverride; promptPattern?: string; idleMs?: number; lineEnding?: LineEndingSetting }
    ): ExecPlan | { error: string } {
        const tabAny = session.tab as any;
        const profile = tabAny.profile || {};
        const rules: ExecRule[] = this.config.store.mcp?.execRules || [];
        const rule = findMatchingRule(rules, {
            title: session.tab.title || '',
            profileName: profile.name || '',
            profileId: profile.id || ''
        });
        const ruleLabel = rule ? `rule "${rule.match}"` : '';

        const patternSource = params.promptPattern ?? rule?.promptPattern;
        const compiled = compilePromptPattern(patternSource);
        if (compiled.error) {
            return { error: compiled.error };
        }
        const idleMs = clampIdleMs(params.idleMs ?? rule?.idleMs);
        const lineSetting: LineEndingSetting | undefined =
            params.lineEnding && params.lineEnding !== 'auto' ? params.lineEnding : rule?.lineEnding;

        let mode: ExecMode;
        let reason: string;
        let template: string | undefined;
        let promptLine: string | undefined;

        const explicit = params.shell && params.shell !== 'auto' ? params.shell : undefined;
        const fromRule = !explicit && rule && rule.mode !== 'auto' ? rule.mode : undefined;

        if (explicit) {
            mode = explicit;
            reason = 'requested by shell parameter';
        } else if (fromRule === 'template') {
            const problem = validateTemplate(rule?.template);
            if (problem) {
                return { error: `${ruleLabel}: ${problem}` };
            }
            mode = 'template';
            template = rule?.template;
            reason = ruleLabel;
        } else if (fromRule) {
            mode = fromRule;
            reason = ruleLabel;
        } else {
            const tail = this.getTerminalPlainText(session, 15);
            const options = profile.options || {};
            promptLine = lastNonEmptyLine(tail).slice(-160);
            const auto = resolveAutoMode({
                promptLine: lastNonEmptyLine(tail),
                recentText: tail,
                shellPath: `${options.command || ''} ${options.shell || ''}`,
                learned: this.learnedModes.get(session.sessionId),
                osc133Seen: this.osc133Sessions.has(session.sessionId)
            });
            if (auto.mode) {
                mode = auto.mode;
                reason = `auto: ${auto.reason}`;
            } else {
                mode = this.detectShellType(session);
                reason = `auto: ${auto.reason}`;
            }
            if (rule) {
                reason += ` (${ruleLabel} adjusts prompt/line ending)`;
            }
        }

        if (mode === 'osc133' && !(tabAny.session as any)?.output$) {
            mode = 'raw';
            reason += '; OSC 133 needs the session output stream, using raw mode';
        }

        return {
            mode,
            reason,
            lineEnding: lineEndingFor(mode, lineSetting),
            idleMs,
            promptRegex: compiled.regex,
            template,
            escape: rule?.escape,
            promptLine,
            auto: !explicit && !fromRule
        };
    }

    /** Send one command with the planned driver and wait for its result */
    private async runPlannedCommand(
        session: TerminalSessionWithTab,
        command: string,
        plan: ExecPlan,
        activeCommand: ActiveCommand,
        timeout: number,
        isAborted: () => boolean
    ): Promise<{ result: CommandResult; prompt: PromptContext }> {
        const { startMarker, endMarker } = activeCommand;

        // Prompt context for completion detection and wrapper-rejection fallback
        const before = this.getTerminalPlainText(session);
        const prompt: PromptContext = {
            before,
            learnedPrompt: lastNonEmptyLine(before),
            idleMs: plan.idleMs,
            promptRegex: plan.promptRegex
        };

        let result: CommandResult;
        if (isPosixMode(plan.mode)) {
            // Setup Stream Capture if enabled
            const useStreamCapture = this.config.store.mcp?.useStreamCapture ?? false;
            let outputStream$: ReplaySubject<string> | undefined;
            let rawSubscription: Subscription | undefined;

            if (useStreamCapture) {
                const sessionAny = session.tab.session as any;
                if (sessionAny?.output$) {
                    outputStream$ = new ReplaySubject<string>();
                    rawSubscription = sessionAny.output$.subscribe(outputStream$);
                    this.logger.debug(`[Exec] Stream capture enabled for session ${session.sessionId}`);
                } else {
                    this.logger.warn(`[Exec] Stream capture requested but output$ unavailable. Fallback to buffer.`);
                }
            }

            // Send command with markers - use shell-aware wrapper
            const wrappedCommand = this.getWrappedCommand(command, startMarker, endMarker, plan.mode);
            this.activity.send(session.tab, wrappedCommand + plan.lineEnding);

            this.logger.info(`Executing command: ${command} in session ${session.sessionId} (shell: ${plan.mode}, stream: ${!!outputStream$})`);

            // Wait for output
            if (outputStream$) {
                result = await this.waitForCommandOutputViaStream(outputStream$, startMarker, endMarker, timeout, isAborted, session, prompt);
            } else {
                result = await this.waitForCommandOutputViaBuffer(session, startMarker, endMarker, timeout, isAborted, prompt);
            }

            // Clean up stream resources
            if (rawSubscription) {
                rawSubscription.unsubscribe();
            }
        } else if (plan.mode === 'powershell' || plan.mode === 'cmd' || plan.mode === 'template') {
            const lines = plan.mode === 'template'
                ? buildTemplateLines(plan.template || '', command, startMarker, endMarker, plan.escape)
                : [buildBuiltinWrapper(command, startMarker, endMarker, plan.mode)];
            this.activity.send(session.tab, lines.map(line => line + plan.lineEnding).join(''));
            this.logger.info(`Executing command: ${command} in session ${session.sessionId} (mode: ${plan.mode})`);
            result = await this.waitForMarkedOutput(session, startMarker, endMarker, plan.mode === 'template', timeout, isAborted, prompt);
        } else if (plan.mode === 'osc133') {
            result = await this.runWithSemanticMarks(session, command, plan.lineEnding, timeout, isAborted, prompt);
        } else {
            this.activity.send(session.tab, command + plan.lineEnding);
            this.logger.info(`Executing command: ${command} in session ${session.sessionId} (mode: raw)`);
            result = await this.waitForPromptReturn(session, command, timeout, isAborted, prompt);
        }
        return { result, prompt };
    }

    // ============== Restored tabs (Issue #18) ==============

    /**
     * Tabby attaches a terminal and starts its session (SSH connection, local shell) only when the
     * tab is first shown. Tabs restored at startup stay unstarted until then.
     */
    private isTerminalReady(session: TerminalSessionWithTab): boolean {
        return (session.tab as any).frontendIsReady !== false;
    }

    private async waitUntil(condition: () => boolean, timeoutMs: number, intervalMs = 100): Promise<boolean> {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            if (condition()) {
                return true;
            }
            await new Promise(resolve => setTimeout(resolve, intervalMs));
        }
        return condition();
    }

    /**
     * Make sure the terminal of this tab has started.
     * - `focused`: exec_command already selected the tab, so only wait.
     * - Otherwise start it in the background when Settings → MCP → Execution allows it.
     */
    private async ensureTerminalReady(
        session: TerminalSessionWithTab,
        focused: boolean
    ): Promise<{ ready: boolean; woke?: 'focus' | 'background' | 'switch'; error?: string; hint?: string }> {
        if (this.isTerminalReady(session)) {
            return { ready: true };
        }

        let woke: 'focus' | 'background' | 'switch' | undefined;
        if (focused && await this.waitUntil(() => this.isTerminalReady(session), 5000)) {
            woke = 'focus';
        }
        if (!woke && this.config.store.mcp?.backgroundExecution?.wakeRestoredTabs === true) {
            woke = await this.wakeTerminal(session);
        }
        if (!woke) {
            return {
                ready: false,
                error: 'This restored tab has not started yet. Tabby starts a restored tab (and its SSH connection) only after it has been shown once.',
                hint: 'Show the tab once (select_tab or focus_pane), or enable "Start restored tabs in the background" in Settings → MCP → Execution.'
            };
        }
        this.logger.info(`[Exec] Started restored tab ${session.sessionId} (${woke})`);

        const tabAny = session.tab as any;
        const started = await this.waitUntil(() =>
            tabAny.session?.open === true || !!this.getKeyboardInteractivePrompt(session) || tabAny.reconnectOffered === true, 20000, 200);
        if (this.getKeyboardInteractivePrompt(session)) {
            return {
                ready: false,
                woke,
                error: 'The tab started and SSH authentication is waiting for input.',
                hint: 'Answer it with submit_keyboard_interactive_response, then retry.'
            };
        }
        if (!started || tabAny.session?.open !== true) {
            return {
                ready: false,
                woke,
                error: 'The tab started but its session did not open within 20 seconds (it may be asking for a password or failed to connect).',
                hint: 'Check the tab with get_terminal_buffer; use reconnect_session if it offers to reconnect.'
            };
        }

        // Let the shell draw its prompt before the command is typed
        let last = '';
        let stableSince = Date.now();
        await this.waitUntil(() => {
            const tail = this.getTerminalPlainText(session, 5);
            if (tail !== last) {
                last = tail;
                stableSince = Date.now();
            }
            return tail.trim().length > 0 && Date.now() - stableSince >= 800;
        }, 8000, 150);
        return { ready: true, woke };
    }

    /**
     * Start a restored tab without showing it. Inactive tabs are laid out off-screen at full size,
     * so a focus event lets Tabby attach the terminal there; keyboard focus is handed straight back.
     * Falls back to showing the tab briefly and returning to the previous one.
     */
    private async wakeTerminal(session: TerminalSessionWithTab): Promise<'background' | 'switch' | undefined> {
        const tabAny = session.tab as any;
        const previous = (typeof document !== 'undefined' ? document.activeElement : null) as HTMLElement | null;
        const content: HTMLElement | undefined = tabAny.content?.nativeElement;
        const keepUserFocus = () => {
            try {
                const active = document.activeElement;
                if (previous && active && active !== previous && content?.contains(active) && document.contains(previous)) {
                    previous.focus();
                }
            } catch {
                // Nothing to restore
            }
        };

        if (typeof tabAny.emitFocused === 'function') {
            tabAny.emitFocused();
            const ready = await this.waitUntil(() => {
                keepUserFocus();
                return this.isTerminalReady(session);
            }, 3000, 50);
            tabAny.emitBlurred?.();
            // xterm can take keyboard focus a moment after attaching
            for (let i = 0; i < 6; i++) {
                await new Promise(resolve => setTimeout(resolve, 100));
                keepUserFocus();
            }
            if (ready) {
                return 'background';
            }
        }

        const previousTab = this.app.activeTab;
        this.app.selectTab(session.tabParent);
        if (session.isSplit && session.tabParent instanceof SplitTabComponent) {
            (session.tabParent as SplitTabComponent).focus(session.tab);
        }
        const ready = await this.waitUntil(() => this.isTerminalReady(session), 5000);
        if (previousTab && previousTab !== session.tabParent) {
            this.app.selectTab(previousTab);
        }
        try {
            if (previous && document.contains(previous)) {
                previous.focus();
            }
        } catch {
            // Nothing to restore
        }
        return ready ? 'switch' : undefined;
    }

    /**
     * Check if a session is valid (tab exists and is connected)
     * Returns true if valid, throws error if invalid
     */
    private ensureSessionValid(session: TerminalSessionWithTab): void {
        const tabAny = session.tab as any;
        const sessionObj = tabAny.session;

        // Debug log to analyze tab state
        // NOTE: tab.destroyed is a Subject<void>, NOT a boolean! Only check session.open
        this.logger.debug(`[ensureSessionValid] Checking session ${session.sessionId}: hasSession=${!!sessionObj}, sessionOpen=${sessionObj?.open}`);

        if (sessionObj && sessionObj.open === false) {
            this.logger.warn(`[ensureSessionValid] Session ${session.sessionId} disconnected: session.open=false`);

            // Remove from active commands but DO NOT throw error yet to avoid false positives
            // until we confirm this logic covers all valid states (e.g. some session types might not have 'open' prop)
            if (this._activeCommands.has(session.sessionId)) {
                // Only strict abort if we are 100% sure. For now, let's just log.
                // const activeCmd = this._activeCommands.get(session.sessionId);
                // activeCmd?.abort();
                // this._activeCommands.delete(session.sessionId);
                // this._activeCommandsSubject.next(new Map(this._activeCommands));
            }

            // PER USER REQUEST: Do not block execution if logic is uncertain. 
            // Just warn for now.
            // throw new Error(`Session ${session.sessionId} is disconnected or tab is closed`);
        }
    }

    /**
     * Tool: Send raw input to terminal (for interactive commands)
     */
    private createSendInputTool(): McpTool {
        return {
            name: 'send_input',
            description: `Send raw input to a terminal. Use this for interactive commands like vim, less, top, etc.
Session targeting: sessionId (recommended) > tabIndex > title > profileName
Special keys: \\x03 (Ctrl+C), \\x04 (Ctrl+D), \\x1b (Escape), \\r (Enter)`,
            schema: z.object({
                input: z.string().describe('Input to send (can include special characters like \\n, \\x03 for Ctrl+C)'),
                sessionId: z.string().optional().describe('Stable session ID (recommended)'),
                tabIndex: z.number().optional().describe('Tab index (legacy)'),
                title: z.string().optional().describe('Match by title'),
                profileName: z.string().optional().describe('Match by profile name')
            }),
            handler: async (params: { input: string; sessionId?: string; tabIndex?: number; title?: string; profileName?: string }, context?: any) => {
                const { input, sessionId, tabIndex, title, profileName } = params;

                const session = this.findSessionByLocator({ sessionId, tabIndex, title, profileName }, McpActivityService.clientOf(context));

                if (!session) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                error: 'No matching terminal session found',
                                hint: 'Use get_session_list to see available sessions'
                            })
                        }]
                    };
                }

                try {
                    this.ensureSessionValid(session);
                } catch (error: any) {
                    return {
                        content: [{ type: 'text', text: JSON.stringify({ success: false, error: error.message }) }]
                    };
                }

                const processedInput = input
                    .replace(/\\n/g, '\n')
                    .replace(/\\r/g, '\r')
                    .replace(/\\t/g, '\t')
                    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

                // Raw input can execute commands through Enter/newline, so command
                // confirmation must not be disabled by the separate SFTP approval option.
                const pairMode = this.config.store.mcp?.pairProgrammingMode;
                if (pairMode?.enabled && pairMode?.showConfirmationDialog) {
                    const confirmed = await this.dialogService.showOperationConfirmation(
                        'send_input',
                        this.describeRequest(context, session),
                        `Terminal input after escape decoding:\n${JSON.stringify(processedInput)}`
                    );
                    if (!confirmed) {
                        return {
                            content: [{ type: 'text', text: JSON.stringify({ success: false, error: 'Input rejected by user' }) }]
                        };
                    }
                }

                const tabAny = session.tab as any;
                let reconnectTriggered = false;
                if ((tabAny.reconnectOffered || tabAny.session?.open === false) && typeof tabAny.reconnect === 'function') {
                    this.logger.info(`[send_input] Session ${session.sessionId} is closed with reconnect offered. Triggering reconnect...`);
                    try {
                        await tabAny.reconnect();
                        reconnectTriggered = true;
                    } catch (e: any) {
                        this.logger.warn(`[send_input] Auto-reconnect failed: ${e.message || e}`);
                    }
                }

                // A restored tab that was never shown has no running session to receive the input
                const readiness = await this.ensureTerminalReady(session, false);
                if (!readiness.ready) {
                    return {
                        content: [{ type: 'text', text: JSON.stringify({ success: false, terminalNotReady: true, sessionId: session.sessionId, error: readiness.error, hint: readiness.hint }) }]
                    };
                }

                // Do not type into a command another AI client is running here (Issue #22).
                // The client that runs it may answer its own prompts.
                const client = McpActivityService.clientOf(context);
                const busy = await this.activity.waitForOthers(session.tab, client, 15000, context?.signal);
                if (busy) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                busy: true,
                                sessionId: session.sessionId,
                                heldBy: busy,
                                error: `Another AI client is running a command in this terminal (${busy.client}: ${busy.tool}).`,
                                hint: 'Retry later or use another terminal. abort_command still works if the command must be stopped.'
                            })
                        }]
                    };
                }

                // The user may have withdrawn access while this call waited.
                this.access.assertAccess(session.tab, McpActivityService.clientOf(context));

                try {
                    this.activity.send(session.tab, processedInput);
                    this.activity.touch(session.tab, client, 'send_input');
                    this.logger.info(`Sent input to session ${session.sessionId}`);

                    return {
                        content: [{
                            type: 'text',
                            text: JSON.stringify({
                                success: true,
                                sessionId: session.sessionId,
                                reconnectTriggered,
                                message: reconnectTriggered ? 'Input sent and session reconnect triggered' : 'Input sent'
                            })
                        }]
                    };
                } catch (error: any) {
                    this.logger.error(`Error sending input to session ${session.sessionId}:`, error);
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                error: `Failed to send input: ${error.message}. Session might be disconnected.`,
                                sessionId: session.sessionId
                            })
                        }]
                    };
                }
            }
        };
    }

    /**
     * Tool: Submit response to Tabby's SSH keyboard-interactive auth panel
     */
    private createSubmitKeyboardInteractiveResponseTool(): McpTool {
        return {
            name: 'submit_keyboard_interactive_response',
            description: `Submit response(s) to an active SSH keyboard-interactive authentication prompt.
Use this for MFA/TOTP prompts shown by Tabby's SSH authentication panel, such as Jumpserver MFA.

This tool targets Tabby's activeKIPrompt object directly; it is different from send_input,
which writes to the terminal pty and cannot answer Tabby's auth form.

Session targeting: sessionId (recommended) > tabIndex > title > profileName`,
            schema: z.object({
                response: z.string().optional().describe('Single response for prompts with one field, such as a 6-digit TOTP code'),
                responses: z.array(z.string()).optional().describe('Responses for multi-prompt keyboard-interactive auth, in prompt order'),
                sessionId: z.string().optional().describe('Stable session ID (recommended)'),
                tabIndex: z.number().optional().describe('Tab index (legacy)'),
                title: z.string().optional().describe('Match by title'),
                profileName: z.string().optional().describe('Match by profile name')
            }),
            handler: async (params: {
                response?: string;
                responses?: string[];
                sessionId?: string;
                tabIndex?: number;
                title?: string;
                profileName?: string;
            }, context?: any) => {
                const { response, responses, sessionId, tabIndex, title, profileName } = params;
                const session = this.findSessionByLocator({ sessionId, tabIndex, title, profileName }, McpActivityService.clientOf(context));

                if (!session) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                error: 'No matching terminal session found',
                                hint: 'Use get_session_list to see available sessions'
                            })
                        }]
                    };
                }

                const prompt = this.getKeyboardInteractivePrompt(session);
                if (!prompt) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                sessionId: session.sessionId,
                                keyboardInteractivePending: false,
                                error: 'No active keyboard-interactive prompt on this session'
                            })
                        }]
                    };
                }

                const providedResponses = responses ?? (response !== undefined ? [response] : undefined);
                if (!providedResponses || providedResponses.length === 0) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                sessionId: session.sessionId,
                                keyboardInteractivePending: true,
                                keyboardInteractivePrompt: this.describeKeyboardInteractivePrompt(prompt),
                                error: 'Provide response or responses'
                            })
                        }]
                    };
                }

                if (!Array.isArray(prompt.responses) || !Array.isArray(prompt.prompts)) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                sessionId: session.sessionId,
                                error: 'Active keyboard-interactive prompt has an unexpected shape',
                                keyboardInteractivePrompt: this.describeKeyboardInteractivePrompt(prompt)
                            })
                        }]
                    };
                }

                if (providedResponses.length !== prompt.prompts.length) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                sessionId: session.sessionId,
                                error: `Expected ${prompt.prompts.length} response(s), got ${providedResponses.length}`,
                                keyboardInteractivePrompt: this.describeKeyboardInteractivePrompt(prompt)
                            })
                        }]
                    };
                }

                if (typeof prompt.respond !== 'function') {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                sessionId: session.sessionId,
                                error: 'Keyboard-interactive prompt does not expose respond()'
                            })
                        }]
                    };
                }

                const pairMode = this.config.store.mcp?.pairProgrammingMode;
                if (pairMode?.enabled && pairMode?.showConfirmationDialog) {
                    const confirmed = await this.dialogService.showOperationConfirmation(
                        'submit_keyboard_interactive_response',
                        this.describeRequest(context, session),
                        `${providedResponses.length} keyboard-interactive response(s)`
                    );
                    if (!confirmed) {
                        return {
                            content: [{
                                type: 'text', text: JSON.stringify({
                                    success: false,
                                    sessionId: session.sessionId,
                                    error: 'Keyboard-interactive response rejected by user'
                                })
                            }]
                        };
                    }
                }

                const previousResponses = [...prompt.responses];
                try {
                    providedResponses.forEach((value, index) => {
                        prompt.responses[index] = value;
                    });

                    prompt.respond();
                    (session.tab as any).activeKIPrompt = null;
                    (session.tab as any).frontend?.focus?.();

                    this.logger.info(`Submitted keyboard-interactive response for session ${session.sessionId}`);
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: true,
                                sessionId: session.sessionId,
                                submitted: true,
                                responseCount: providedResponses.length,
                                message: 'Keyboard-interactive response submitted'
                            })
                        }]
                    };
                } catch (error: any) {
                    prompt.responses.splice(0, prompt.responses.length, ...previousResponses);
                    this.logger.error(`Error submitting keyboard-interactive response for session ${session.sessionId}:`, error);
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                sessionId: session.sessionId,
                                error: `Failed to submit keyboard-interactive response: ${error.message || error}`
                            })
                        }]
                    };
                }
            }
        };
    }

    /**
     * Tool: Reconnect a disconnected terminal session (e.g. SSH session closed)
     */
    private createReconnectSessionTool(): McpTool {
        return {
            name: 'reconnect_session',
            description: `Reconnect a disconnected or closed terminal session (e.g. SSH session displaying "session closed / Press any key to reconnect").
Session targeting: sessionId (recommended) > tabIndex > title > profileName`,
            schema: z.object({
                sessionId: z.string().optional().describe('Stable session ID (recommended)'),
                tabIndex: z.number().optional().describe('Tab index (legacy)'),
                title: z.string().optional().describe('Match by title'),
                profileName: z.string().optional().describe('Match by profile name'),
                timeout: z.number().optional().describe('Timeout in ms waiting for reconnection (default: 15000)')
            }),
            handler: async (params: {
                sessionId?: string;
                tabIndex?: number;
                title?: string;
                profileName?: string;
                timeout?: number;
            }, context?: any) => {
                const session = this.findSessionByLocator(params, McpActivityService.clientOf(context));
                if (!session) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                error: 'No matching terminal session found',
                                hint: 'Use get_session_list to see available sessions'
                            })
                        }]
                    };
                }

                this.activity.touch(session.tab, McpActivityService.clientOf(context), 'reconnect_session');
                const tabAny = session.tab as any;
                if (typeof tabAny.reconnect !== 'function') {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                sessionId: session.sessionId,
                                error: `Tab type ${session.tab.constructor.name} does not support reconnect()`
                            })
                        }]
                    };
                }

                try {
                    this.logger.info(`[reconnect_session] Reconnecting session ${session.sessionId} (${session.tab.title})...`);
                    await tabAny.reconnect();

                    const timeoutMs = params.timeout ?? 15000;
                    const startTime = Date.now();
                    while (Date.now() - startTime < timeoutMs) {
                        if (tabAny.session?.open === true) {
                            break;
                        }
                        await new Promise(r => setTimeout(r, 200));
                    }

                    const reconnected = tabAny.session?.open === true;
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: reconnected,
                                sessionId: session.sessionId,
                                reconnected,
                                sshConnected: tabAny.sshSession?.open === true,
                                keyboardInteractivePending: Boolean(this.getKeyboardInteractivePrompt(session)),
                                message: reconnected
                                    ? 'Session reconnected successfully'
                                    : 'Reconnect initiated, but session is not yet open (may still be connecting or waiting for auth)'
                            })
                        }]
                    };
                } catch (error: any) {
                    this.logger.error(`[reconnect_session] Failed to reconnect session ${session.sessionId}:`, error);
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                sessionId: session.sessionId,
                                error: error.message || String(error)
                            })
                        }]
                    };
                }
            }
        };
    }

    private parseEnvironmentFromBuffer(
        session: TerminalSessionWithTab,
        bufferContent: string,
        useEnhancedHeuristics: boolean
    ): { environment: string; isShell: boolean; promptRaw: string; promptClean: string } {
        const normalizedLines = bufferContent
            .split('\n')
            .map(line => {
                const raw = line.trimEnd();
                const clean = useEnhancedHeuristics
                    ? stripAnsi(raw).replace(/\[[0-9;?]*[a-zA-Z]/g, '').trim()
                    : raw.trim();
                return { raw, clean };
            })
            .filter(line => line.raw.length > 0 || line.clean.length > 0);

        const replMatchers: Array<{ environment: string; pattern: RegExp }> = [
            { environment: 'python', pattern: /^>>>$/ },
            { environment: 'ruby', pattern: /^(irb>|irb\(main\):.*)$/ },
            { environment: 'mysql', pattern: /^mysql>$/ },
            { environment: 'postgres', pattern: /^(postgres[=#>-]?|\w+=>|\w+=#)$/ },
            { environment: 'sqlite', pattern: /^sqlite>$/ },
            { environment: 'mongodb', pattern: /^(mongo>|mongosh>|Enterprise\s.+>)$/ },
            { environment: 'redis', pattern: /^127\.0\.0\.1:\d+>$/ },
            { environment: 'node', pattern: /^>$/ },
        ];

        let environment = 'unknown';
        let isShell = false;
        let promptRaw = '';
        let promptClean = '';
        const fallbackLine = normalizedLines.length > 0 ? normalizedLines[normalizedLines.length - 1] : { raw: '', clean: '' };

        for (let i = normalizedLines.length - 1; i >= 0; i--) {
            const candidate = normalizedLines[i];
            if (!candidate.clean) {
                continue;
            }

            const replMatch = replMatchers.find(m => m.pattern.test(candidate.clean));
            if (replMatch) {
                environment = replMatch.environment;
                promptRaw = candidate.raw;
                promptClean = candidate.clean;
                break;
            }

            // Windows shells and RouterOS end their prompt with '>' (Issue #18)
            const promptKind = classifyPromptLine(candidate.clean);
            if (promptKind === 'powershell' || promptKind === 'cmd' || promptKind === 'routeros') {
                isShell = true;
                environment = promptKind;
                promptRaw = candidate.raw;
                promptClean = candidate.clean;
                break;
            }

            if (/[$#%❯➜]\s*$/.test(candidate.clean)) {
                isShell = true;
                const detectedShell = this.detectShellType(session);
                environment = detectedShell === 'sh' ? 'shell' : detectedShell;
                promptRaw = candidate.raw;
                promptClean = candidate.clean;
                break;
            }
        }

        if (!promptRaw) {
            isShell = true;
            const detectedShell = this.detectShellType(session);
            environment = detectedShell === 'sh' ? 'shell' : detectedShell;
            promptRaw = fallbackLine.raw;
            promptClean = fallbackLine.clean;
        }

        return { environment, isShell, promptRaw, promptClean };
    }

    /**
     * Tool: Get the current environment context of a session
     */
    private createGetSessionEnvironmentTool(): McpTool {
        return {
            name: 'get_session_environment',
            description: `Get the environment context of a terminal session (e.g., bash, python, node, database REPL).
Use this before sending complex commands to ensure the session is in the expected state.
Session targeting: sessionId (recommended) > tabIndex > title > profileName`,
            schema: z.object({
                sessionId: z.string().optional().describe('Stable session ID (recommended)'),
                tabIndex: z.number().optional().describe('Tab index (legacy)'),
                title: z.string().optional().describe('Match by title'),
                profileName: z.string().optional().describe('Match by profile name')
            }),
            handler: async (params: { sessionId?: string; tabIndex?: number; title?: string; profileName?: string }, context?: any) => {
                const environmentDetectionConfig = this.config.store.mcp?.environmentDetection;
                if (environmentDetectionConfig?.enabled === false) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                enabled: false,
                                error: 'Environment detection is disabled in Settings → MCP',
                                hint: 'Enable Environment Detection in the MCP settings page before using get_session_environment.'
                            })
                        }]
                    };
                }

                const session = this.findSessionByLocator(params, McpActivityService.clientOf(context));

                if (!session) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                error: 'No matching terminal session found',
                                hint: 'Use get_session_list to see available sessions'
                            })
                        }]
                    };
                }

                try {
                    this.ensureSessionValid(session);
                } catch (error: any) {
                    return {
                        content: [{ type: 'text', text: JSON.stringify({ success: false, error: error.message }) }]
                    };
                }

                const useEnhancedHeuristics = environmentDetectionConfig?.useEnhancedHeuristics !== false;
                const detectionMode = environmentDetectionConfig?.mode ?? 'heuristic';
                const bufferContent = this.getTerminalBufferText(session);
                const parsed = this.parseEnvironmentFromBuffer(session, bufferContent, useEnhancedHeuristics);
                let environment = parsed.environment;
                let isShell = parsed.isShell;
                const promptRaw = parsed.promptRaw;
                const promptClean = parsed.promptClean;

                const tabAny = session.tab as any;
                const profile = tabAny.profile ? {
                    id: tabAny.profile.id,
                    name: tabAny.profile.name,
                    type: tabAny.profile.type
                } : undefined;

                if (detectionMode === 'active' && isShell) {
                    const activeEnvironment = await this.detectActiveShellEnvironment(session);
                    if (activeEnvironment) {
                        environment = activeEnvironment.environment;
                        isShell = activeEnvironment.isShell;
                    }
                }

                const shell = isShell
                    ? (['bash', 'zsh', 'fish', 'sh', 'shell', 'powershell', 'cmd', 'routeros'].includes(environment) ? environment : this.detectShellType(session))
                    : undefined;

                return {
                    content: [{
                        type: 'text', text: JSON.stringify({
                            success: true,
                            sessionId: session.sessionId,
                            environment,
                            shell,
                            isShell,
                            lastPrompt: promptRaw,
                            normalizedPrompt: promptClean || undefined,
                            cwd: tabAny.session?.cwd,
                            pid: tabAny.session?.pty?.pid,
                            profile
                        }, null, 2)
                    }]
                };
            }
        };
    }

    private async detectActiveShellEnvironment(session: TerminalSessionWithTab): Promise<{ environment: string; isShell: boolean } | null> {
        const tabAny = session.tab as any;
        const sessionObj = tabAny.session;
        if (!sessionObj || sessionObj.open === false) {
            return null;
        }

        // The probe is POSIX/fish syntax; never type it into PowerShell, cmd.exe or a device CLI (Issue #18)
        const plan = this.resolveExecPlan(session, {});
        if ('error' in plan || !isPosixMode(plan.mode)) {
            return null;
        }
        const shell = plan.mode;
        // fish does not support POSIX `if [ -n ... ]; then` syntax, so use a fish-native probe
        const command = shell === 'fish'
            ? `printf '__MCP_ENV__:'; if test -n "$VIRTUAL_ENV"; printf 'python-venv'; else if test -n "$CONDA_DEFAULT_ENV"; printf 'python-conda'; else if test -n "$IN_NIX_SHELL"; printf 'nix-shell'; else; printf 'shell'; end; printf ':__MCP_ENV__'`
            : `printf '__MCP_ENV__:'; if [ -n "$VIRTUAL_ENV" ]; then printf 'python-venv'; elif [ -n "$CONDA_DEFAULT_ENV" ]; then printf 'python-conda'; elif [ -n "$IN_NIX_SHELL" ]; then printf 'nix-shell'; else printf 'shell'; fi; printf ':__MCP_ENV__'`;

        try {
            const startMarker = `__MCP_ENV_START_${Date.now()}__`;
            const endMarker = `__MCP_ENV_END_${Date.now()}__`;
            const wrappedCommand = this.getWrappedCommand(command, startMarker, endMarker, shell);
            this.activity.send(session.tab, wrappedCommand + '\n');
            const result = await this.waitForCommandOutputViaBuffer(session, startMarker, endMarker, 3000, () => false);
            const match = result.output.match(/__MCP_ENV__:(.+?):__MCP_ENV__/);
            if (!match) {
                return null;
            }
            const marker = match[1].trim();
            if (marker === 'python-venv' || marker === 'python-conda' || marker === 'nix-shell') {
                return { environment: marker, isShell: false };
            }
            return { environment: shell === 'sh' ? 'shell' : shell, isShell: true };
        } catch {
            return null;
        }
    }

    /**
     * Tool: Get terminal buffer content
     */
    private createGetTerminalBufferTool(): McpTool {
        return {
            name: 'get_terminal_buffer',
            description: `Get the content of a terminal buffer. Use this to check command output after using send_input or async exec_command.
Session targeting: sessionId (recommended) > tabIndex > title > profileName`,
            schema: z.object({
                sessionId: z.string().optional().describe('Stable session ID (recommended)'),
                tabIndex: z.number().optional().describe('Tab index (legacy)'),
                title: z.string().optional().describe('Match by title'),
                profileName: z.string().optional().describe('Match by profile name'),
                lastNLines: z.number().optional().describe('Get only the last N lines (default: all)'),
                startLine: z.number().optional().describe('Start line (0-indexed)'),
                endLine: z.number().optional().describe('End line (exclusive)')
            }),
            handler: async (params: {
                sessionId?: string;
                tabIndex?: number;
                title?: string;
                profileName?: string;
                lastNLines?: number;
                startLine?: number;
                endLine?: number;
            }, context?: any) => {
                const { sessionId, tabIndex, title, profileName, lastNLines, startLine, endLine } = params;

                const session = this.findSessionByLocator({ sessionId, tabIndex, title, profileName }, McpActivityService.clientOf(context));

                if (!session) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                error: 'No matching terminal session found',
                                hint: 'Use get_session_list to see available sessions'
                            })
                        }]
                    };
                }

                try {
                    this.ensureSessionValid(session);
                } catch (error: any) {
                    return {
                        content: [{ type: 'text', text: JSON.stringify({ success: false, error: error.message }) }]
                    };
                }

                if (!this.isTerminalReady(session)) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                terminalNotReady: true,
                                sessionId: session.sessionId,
                                error: 'This restored tab has not been shown yet, so Tabby has not started its terminal and there is no output to read.',
                                hint: 'Show the tab once (select_tab or focus_pane). exec_command and send_input can start it in the background when "Start restored tabs in the background" is enabled.'
                            })
                        }]
                    };
                }

                const bufferContent = this.getTerminalBufferText(session);
                const lines = bufferContent.split('\n');

                let selectedLines: string[];
                if (lastNLines !== undefined) {
                    selectedLines = lines.slice(-lastNLines);
                } else {
                    const start = startLine ?? 0;
                    const end = endLine ?? lines.length;
                    selectedLines = lines.slice(start, end);
                }

                return {
                    content: [{
                        type: 'text', text: JSON.stringify({
                            success: true,
                            sessionId: session.sessionId,
                            tabIndex: session.tabIndex,
                            totalLines: lines.length,
                            returnedLines: selectedLines.length,
                            content: selectedLines.join('\n')
                        })
                    }]
                };
            }
        };
    }

    /**
     * Tool: Abort running command
     */
    private createAbortCommandTool(): McpTool {
        return {
            name: 'abort_command',
            description: `Abort a running command by sending Ctrl+C.
Session targeting: sessionId (recommended) > tabIndex > title > profileName`,
            schema: z.object({
                sessionId: z.string().optional().describe('Stable session ID (recommended)'),
                tabIndex: z.number().optional().describe('Tab index (legacy)'),
                title: z.string().optional().describe('Match by title'),
                profileName: z.string().optional().describe('Match by profile name')
            }),
            handler: async (params: { sessionId?: string; tabIndex?: number; title?: string; profileName?: string }, context?: any) => {
                const { sessionId, tabIndex, title, profileName } = params;

                const session = this.findSessionByLocator({ sessionId, tabIndex, title, profileName }, McpActivityService.clientOf(context));

                if (!session) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                error: 'No matching terminal session found'
                            })
                        }]
                    };
                }

                // Emergency stop: never waits for the terminal, whoever is running in it.
                this.activity.touch(session.tab, McpActivityService.clientOf(context), 'abort_command');
                const activeCommand = this._activeCommands.get(session.sessionId);
                if (activeCommand) {
                    activeCommand.abort();
                    this._activeCommands.delete(session.sessionId);
                    this._activeCommandsSubject.next(new Map(this._activeCommands));
                }

                // Send Ctrl+C
                const sent = this.sendCtrlC(session);
                if (!sent) {
                    return {
                        content: [{
                            type: 'text',
                            text: JSON.stringify({
                                success: false,
                                sessionId: session.sessionId,
                                error: 'Could not send Ctrl+C: the session is closed or input failed'
                            })
                        }]
                    };
                }

                this.logger.info(`Aborted command in session ${session.sessionId}`);
                return { content: [{ type: 'text', text: JSON.stringify({ success: true, sessionId: session.sessionId, message: 'Ctrl+C sent' }) }] };
            }
        };
    }

    /**
     * Tool: Get status of active commands
     */
    private createGetCommandStatusTool(): McpTool {
        return {
            name: 'get_command_status',
            description: 'Get the status of active/running commands across all terminals',
            schema: z.object({}),
            handler: async (_params: any, context?: any) => {
                const visible = new Set(this.findTerminalSessions().filter(s => this.access.canAccess(s.tab, McpActivityService.clientOf(context))).map(s => s.sessionId));
                const activeCommands = Array.from(this._activeCommands.entries()).filter(([sessionId]) => visible.has(sessionId)).map(([sessionId, cmd]) => ({
                    sessionId,
                    tabIndex: cmd.tabId,
                    command: cmd.command,
                    startedAt: new Date(cmd.timestamp).toISOString(),
                    runningFor: `${Math.round((Date.now() - cmd.timestamp) / 1000)}s`
                }));

                return {
                    content: [{
                        type: 'text', text: JSON.stringify({
                            success: true,
                            activeCommands,
                            count: activeCommands.length
                        }, null, 2)
                    }]
                };
            }
        };
    }

    /**
     * Tool: Focus a specific pane in a split tab
     */
    private createFocusPaneTool(): McpTool {
        return {
            name: 'focus_pane',
            description: `Focus a specific pane in a split terminal tab.
Use sessionId to identify the exact pane to focus.
After focusing, commands sent to that split tab will go to the focused pane.`,
            schema: z.object({
                sessionId: z.string().describe('Session ID of the pane to focus (from get_session_list)')
            }),
            handler: async (params: { sessionId: string }, context?: any) => {
                const { sessionId } = params;

                const session = this.findSessionByLocator({ sessionId }, McpActivityService.clientOf(context));
                if (!session) {
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: false,
                                error: 'No matching session found'
                            })
                        }]
                    };
                }

                // Check if the session is in a split tab
                if (session.isSplit && session.tabParent instanceof SplitTabComponent) {
                    const splitTab = session.tabParent as SplitTabComponent;
                    splitTab.focus(session.tab);

                    this.logger.info(`Focused pane ${session.paneIndex} in split tab`);
                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: true,
                                message: `Focused pane ${session.paneIndex} of ${session.totalPanes}`,
                                sessionId: session.sessionId,
                                paneIndex: session.paneIndex,
                                title: session.tab.title
                            })
                        }]
                    };
                } else {
                    // Not in a split, just select the tab
                    this.app.selectTab(session.tabParent);

                    return {
                        content: [{
                            type: 'text', text: JSON.stringify({
                                success: true,
                                message: 'Selected tab (not a split pane)',
                                sessionId: session.sessionId
                            })
                        }]
                    };
                }
            }
        };
    }

    /**
     * Find all terminal sessions with stable IDs
     * Enhanced to include split pane information
     */
    public findTerminalSessions(): TerminalSessionWithTab[] {
        const sessions: TerminalSessionWithTab[] = [];
        let globalIndex = 0;

        this.app.tabs.forEach((tab: BaseTabComponent, appTabIndex: number) => {
            if (tab instanceof BaseTerminalTabComponent) {
                // Single terminal tab (not in a split)
                const sessionId = this.getOrCreateSessionId(tab);
                sessions.push({
                    sessionId,
                    tabIndex: globalIndex++,
                    tabParent: tab,
                    tab: tab as BaseTerminalTabComponent,
                    isSplit: false
                });
            } else if (tab instanceof SplitTabComponent) {
                // Split tab containing multiple panes
                const splitTab = tab as SplitTabComponent;
                const childTabs = splitTab.getAllTabs().filter(
                    (childTab: BaseTabComponent) => childTab instanceof BaseTerminalTabComponent &&
                        (childTab as BaseTerminalTabComponent).frontend !== undefined
                );
                const focusedTab = splitTab.getFocusedTab();
                const totalPanes = childTabs.length;

                childTabs.forEach((childTab: BaseTabComponent, paneIdx: number) => {
                    const termTab = childTab as BaseTerminalTabComponent;
                    const sessionId = this.getOrCreateSessionId(termTab);
                    sessions.push({
                        sessionId,
                        tabIndex: globalIndex++,
                        tabParent: tab,
                        tab: termTab,
                        isSplit: true,
                        splitTabIndex: appTabIndex,
                        paneIndex: paneIdx,
                        totalPanes: totalPanes,
                        isFocusedPane: childTab === focusedTab
                    });
                });
            }
        });

        return sessions;
    }

    /**
     * Plain screen text (escape sequences removed, wrapped rows joined, trailing empty rows dropped).
     * With maxLines, only the last logical lines are read, which keeps polling cheap.
     */
    private getTerminalPlainText(session: TerminalSessionWithTab, maxLines?: number): string {
        try {
            const xtermInstance = (session.tab.frontend as any)?.xterm;
            const buffer = xtermInstance?.buffer?.active;
            if (!buffer || typeof buffer.getLine !== 'function') {
                const lines = trimTrailingEmptyLines(splitLines(normalizeTerminalText(this.getTerminalBufferText(session))));
                return (maxLines ? lines.slice(-maxLines) : lines).join('\n');
            }
            const logical: string[] = [];
            let pending = '';
            for (let i = buffer.length - 1; i >= 0; i--) {
                const row = buffer.getLine(i);
                if (!row) {
                    continue;
                }
                pending = row.translateToString(false) + pending;
                if (row.isWrapped && i > 0) {
                    continue;
                }
                const text = pending.trimEnd();
                pending = '';
                if (logical.length === 0 && !text) {
                    continue;
                }
                logical.push(text);
                if (maxLines && logical.length >= maxLines) {
                    break;
                }
            }
            return logical.reverse().join('\n');
        } catch (err) {
            this.logger.debug('Error reading plain terminal text:', err);
            return '';
        }
    }

    /** Is the underlying session still open? */
    private isSessionOpen(session: TerminalSessionWithTab): boolean {
        const sessionObj = (session.tab as any).session;
        return !(sessionObj && sessionObj.open === false);
    }

    /** Send Ctrl+C once, unless the session is already closed. */
    private sendCtrlC(session: TerminalSessionWithTab): boolean {
        if (!this.isSessionOpen(session)) {
            return false;
        }
        try {
            this.activity.send(session.tab, '\x03');
            return true;
        } catch (error: any) {
            this.logger.warn(`[Exec] Failed to send Ctrl+C to session ${session.sessionId}: ${error?.message || error}`);
            return false;
        }
    }

    /** Best-effort wait for the prompt after Ctrl+C; bounded so the MCP response is not held. */
    private async waitForPromptAfterAbort(
        session: TerminalSessionWithTab,
        prompt: PromptContext,
        maxMs: number
    ): Promise<boolean> {
        const idle = this.createIdleTracker(session);
        const baseline = tailLines(prompt.before, 30);
        // A longer idleMs is meant for detecting completion of normal output. After Ctrl+C the
        // prompt appears immediately, so waiting that long would only delay the MCP response.
        const drainIdleMs = Math.min(prompt.idleMs, 500);
        return this.waitUntil(() => {
            const { tail, idleFor } = idle();
            if (tail === baseline) {
                return false;
            }
            return isPromptReturned(
                lastNonEmptyLine(tail),
                prompt.learnedPrompt,
                idleFor,
                drainIdleMs,
                prompt.promptRegex
            );
        }, maxMs, 100);
    }

    /** Stop a command that outlived its wait. Shell-like modes only; raw device CLIs are left alone. */
    private async stopRemoteCommand(
        session: TerminalSessionWithTab,
        mode: ExecMode,
        prompt: PromptContext,
        drainMs: number
    ): Promise<boolean> {
        if (!supportsInterrupt(mode)) {
            return false;
        }
        if (!this.sendCtrlC(session)) {
            return false;
        }
        this.logger.info(`[Exec] Sent Ctrl+C to session ${session.sessionId} after the wait ended`);
        await this.waitForPromptAfterAbort(session, prompt, drainMs);
        return true;
    }

    /** Returns the last screen lines and how long they have stayed unchanged */
    private createIdleTracker(session: TerminalSessionWithTab): () => { tail: string; idleFor: number } {
        let signature: string | undefined;
        let changedAt = Date.now();
        return () => {
            const tail = this.getTerminalPlainText(session, 30);
            if (tail !== signature) {
                signature = tail;
                changedAt = Date.now();
            }
            return { tail, idleFor: Date.now() - changedAt };
        };
    }

    private getClosedSessionResult(session: TerminalSessionWithTab): CommandResult | null {
        const tabAny = session.tab as any;
        if (tabAny.session && tabAny.session.open === false) {
            const canReconnect = typeof tabAny.reconnect === 'function';
            return {
                success: false,
                output: '',
                error: canReconnect
                    ? "Session is closed ('Press any key to reconnect'). Use reconnect_session to reconnect."
                    : 'Session disconnected during execution',
                canReconnect,
                exitCode: -1
            };
        }
        return null;
    }

    /**
     * The start marker was never printed, the prompt is back and the screen is quiet:
     * the shell did not understand the wrapper (Issue #18). Report it instead of waiting for the timeout.
     */
    private checkWrapperRejected(
        session: TerminalSessionWithTab,
        startMarker: string,
        prompt: PromptContext,
        tail: string,
        idleFor: number
    ): CommandResult | null {
        if (idleFor < Math.max(WRAPPER_REJECT_IDLE_MS, prompt.idleMs * 2)) {
            return null;
        }
        if (tail === tailLines(prompt.before, 30)) {
            return null;
        }
        const line = lastNonEmptyLine(tail);
        if (line.includes(startMarker) || !isPromptReturned(line, prompt.learnedPrompt, idleFor, prompt.idleMs, prompt.promptRegex)) {
            return null;
        }
        const full = this.getTerminalPlainText(session);
        if (findPrintedStartMarker(full, startMarker) !== -1) {
            return null;
        }
        return {
            success: false,
            output: extractRawOutput(prompt.before, full, '').output,
            exitCode: null,
            exitCodeKnown: false,
            wrapperRejected: true,
            error: 'The session did not run the command wrapper, so the command may not have run. This does not look like the detected shell.',
            hint: 'Retry with shell: "raw", or add a rule in Settings → MCP → Execution. Later commands at this prompt use raw mode automatically.'
        };
    }

    /** Remember sessions whose shell reports command-finished marks (OSC 133/633 D) */
    private watchSemanticMarks(session: TerminalSessionWithTab): () => void {
        const output$ = (session.tab.session as any)?.output$;
        if (!output$ || typeof output$.subscribe !== 'function') {
            return () => undefined;
        }
        let carry = '';
        const subscription: Subscription = output$.subscribe((chunk: string) => {
            const text = carry + chunk;
            if (containsCommandFinishedMark(text)) {
                this.osc133Sessions.add(session.sessionId);
            }
            carry = text.slice(-64);
        });
        return () => subscription.unsubscribe();
    }

    /** PowerShell, cmd.exe and template wrappers: wait for the printed end marker on the plain screen */
    private async waitForMarkedOutput(
        session: TerminalSessionWithTab,
        startMarker: string,
        endMarker: string,
        anchored: boolean,
        timeout: number,
        isAborted: () => boolean,
        prompt: PromptContext
    ): Promise<CommandResult> {
        const startTime = Date.now();
        const pollInterval = this.config.store.mcp?.timing?.pollInterval ?? 100;
        const idle = this.createIdleTracker(session);

        while (Date.now() - startTime < timeout) {
            if (isAborted()) {
                return { success: false, output: '', error: 'Command aborted', aborted: true };
            }
            const closed = this.getClosedSessionResult(session);
            if (closed) {
                return closed;
            }

            const { tail, idleFor } = idle();
            if (findEndMarker(tail, endMarker, anchored)) {
                const full = this.getTerminalPlainText(session);
                const end = findEndMarker(full, endMarker, anchored);
                if (end) {
                    const { output, truncated } = extractMarkedOutput(full, startMarker, end);
                    return {
                        success: end.exitCode === null || end.exitCode === 0,
                        output: truncated ? `[MCP Warning: Output truncated, start marker missing]\n${output}` : output,
                        exitCode: end.exitCode,
                        ...(end.exitCode === null ? { exitCodeKnown: false } : {})
                    };
                }
            }

            const rejected = this.checkWrapperRejected(session, startMarker, prompt, tail, idleFor);
            if (rejected) {
                return rejected;
            }
            await new Promise(resolve => setTimeout(resolve, pollInterval));
        }

        if (isAborted()) {
            return { success: false, output: '', error: 'Command aborted', aborted: true };
        }
        const full = this.getTerminalPlainText(session);
        const startIndex = findPrintedStartMarker(full, startMarker);
        return {
            success: false,
            output: startIndex !== -1 ? full.slice(startIndex).trim() : '',
            error: startIndex !== -1 ? 'Command timeout (partial output captured)' : 'Command timeout',
            exitCode: -1,
            timedOut: true
        };
    }

    /** Raw mode: the command is sent as typed; completion is the returned prompt after a quiet period */
    private async waitForPromptReturn(
        session: TerminalSessionWithTab,
        command: string,
        timeout: number,
        isAborted: () => boolean,
        prompt: PromptContext
    ): Promise<CommandResult> {
        const startTime = Date.now();
        const pollInterval = this.config.store.mcp?.timing?.pollInterval ?? 100;
        const idle = this.createIdleTracker(session);
        const initialTail = tailLines(prompt.before, 30);

        while (Date.now() - startTime < timeout) {
            if (isAborted()) {
                return { success: false, output: '', error: 'Command aborted', aborted: true };
            }
            const closed = this.getClosedSessionResult(session);
            if (closed) {
                return closed;
            }

            const { tail, idleFor } = idle();
            if (tail !== initialTail) {
                const line = lastNonEmptyLine(tail);
                if (!isEchoLine(line, command)) {
                    if (isPagerLine(line) && idleFor >= prompt.idleMs) {
                        const full = this.getTerminalPlainText(session);
                        return {
                            success: true,
                            output: extractRawOutput(prompt.before, full, command).output,
                            exitCode: null,
                            exitCodeKnown: false,
                            pagerDetected: true,
                            hint: 'Output is paused by a pager. Send a space or "q" with send_input, or turn paging off on the device.'
                        };
                    }
                    if (isPromptReturned(line, prompt.learnedPrompt, idleFor, prompt.idleMs, prompt.promptRegex)) {
                        const full = this.getTerminalPlainText(session);
                        return {
                            success: true,
                            output: extractRawOutput(prompt.before, full, command).output,
                            exitCode: null,
                            exitCodeKnown: false
                        };
                    }
                }
            }
            await new Promise(resolve => setTimeout(resolve, pollInterval));
        }

        if (isAborted()) {
            return { success: false, output: '', error: 'Command aborted', aborted: true };
        }
        const full = this.getTerminalPlainText(session);
        return {
            success: false,
            output: extractRawOutput(prompt.before, full, command, false).output,
            error: 'Command timeout (the prompt did not return; partial output captured)',
            exitCode: -1,
            hint: 'For an unusual prompt pass promptPattern; for long output that pauses, raise idleMs.',
            timedOut: true
        };
    }

    /** OSC 133 mode: send the command as typed and wait for the shell's command-finished mark */
    private async runWithSemanticMarks(
        session: TerminalSessionWithTab,
        command: string,
        lineEnding: string,
        timeout: number,
        isAborted: () => boolean,
        prompt: PromptContext
    ): Promise<CommandResult> {
        const output$ = (session.tab.session as any)?.output$;
        if (!output$ || typeof output$.subscribe !== 'function') {
            this.activity.send(session.tab, command + lineEnding);
            return this.waitForPromptReturn(session, command, timeout, isAborted, prompt);
        }

        let data = '';
        const subscription: Subscription = output$.subscribe((chunk: string) => { data += chunk; });
        this.activity.send(session.tab, command + lineEnding);
        this.logger.info(`Executing command: ${command} in session ${session.sessionId} (mode: osc133)`);

        try {
            const startTime = Date.now();
            const pollInterval = this.config.store.mcp?.timing?.pollInterval ?? 100;
            const idle = this.createIdleTracker(session);
            const initialTail = tailLines(prompt.before, 30);

            while (Date.now() - startTime < timeout) {
                if (isAborted()) {
                    return { success: false, output: '', error: 'Command aborted', aborted: true };
                }
                const closed = this.getClosedSessionResult(session);
                if (closed) {
                    return closed;
                }

                const parsed = parseSemanticCommand(data);
                if (parsed.done) {
                    return {
                        success: parsed.exitCode === null || parsed.exitCode === 0,
                        output: parsed.output,
                        exitCode: parsed.exitCode,
                        ...(parsed.exitCode === null ? { exitCodeKnown: false } : {})
                    };
                }

                // The shell stopped sending marks: accept the returned prompt instead
                const { tail, idleFor } = idle();
                const line = lastNonEmptyLine(tail);
                if (tail !== initialTail && !isEchoLine(line, command) &&
                    idleFor >= Math.max(WRAPPER_REJECT_IDLE_MS, prompt.idleMs * 2) &&
                    isPromptReturned(line, prompt.learnedPrompt, idleFor, prompt.idleMs, prompt.promptRegex)) {
                    this.osc133Sessions.delete(session.sessionId);
                    const full = this.getTerminalPlainText(session);
                    return {
                        success: true,
                        output: extractRawOutput(prompt.before, full, command).output,
                        exitCode: null,
                        exitCodeKnown: false,
                        hint: 'No OSC 133 command-finished mark arrived; completion was taken from the returned prompt.'
                    };
                }
                await new Promise(resolve => setTimeout(resolve, pollInterval));
            }

            if (isAborted()) {
                return { success: false, output: '', error: 'Command aborted', aborted: true };
            }
            const newline = data.indexOf('\n');
            return {
                success: false,
                output: newline !== -1 ? normalizeTerminalText(data.slice(newline + 1)).trim() : '',
                error: 'Command timeout (no OSC 133 command-finished mark)',
                exitCode: -1,
                timedOut: true
            };
        } finally {
            subscription.unsubscribe();
        }
    }

    /**
     * Get terminal buffer as text
     */
    private getTerminalBufferText(session: TerminalSessionWithTab): string {
        try {
            const frontend = session.tab.frontend as XTermFrontend;
            if (!frontend) {
                return '';
            }

            // Access xterm through type assertion since it may be private
            const xtermInstance = (frontend as any).xterm;
            if (!xtermInstance) {
                return '';
            }

            // Check if serialize addon is already registered
            let serializeAddon = (xtermInstance as any)._addonManager?._addons?.find(
                (addon: any) => addon.instance instanceof SerializeAddon
            )?.instance;

            if (!serializeAddon) {
                serializeAddon = new SerializeAddon();
                xtermInstance.loadAddon(serializeAddon);
            }

            return serializeAddon.serialize();
        } catch (err) {
            this.logger.error('Error getting terminal buffer:', err);
            return '';
        }
    }

    /**
     * Wait for command output between markers
     * Timing is configurable via Settings → MCP → Timing
     */
    private async waitForCommandOutputViaBuffer(
        session: TerminalSessionWithTab,
        startMarker: string,
        endMarker: string,
        timeout: number,
        isAborted: () => boolean,
        prompt?: PromptContext
    ): Promise<CommandResult> {
        const startTime = Date.now();
        const idle = this.createIdleTracker(session);

        // Get timing config (with fallback defaults)
        const timing = this.config.store.mcp?.timing || {};
        const pollInterval = timing.pollInterval ?? 100;
        const initialDelay = timing.initialDelay ?? 0;

        // Optional initial delay (configurable, default 0)
        if (initialDelay > 0) {
            await new Promise(resolve => setTimeout(resolve, initialDelay));
        }

        while (Date.now() - startTime < timeout) {
            if (isAborted()) {
                return { success: false, output: '', error: 'Command aborted', aborted: true };
            }

            // Check if session is still valid - abort immediately if disconnected
            // NOTE: tab.destroyed is a Subject<void>, NOT a boolean! Only check session.open
            const tabAny = session.tab as any;
            const sessionObj = tabAny.session;
            if (sessionObj && sessionObj.open === false) {
                this.logger.warn(`[waitForCommandOutput] Session ${session.sessionId} disconnected: session.open=false`);
                const canReconnect = typeof tabAny.reconnect === 'function';
                return {
                    success: false,
                    output: '',
                    error: canReconnect
                        ? "Session is closed ('Press any key to reconnect'). Use reconnect_session to reconnect."
                        : 'Session disconnected during execution',
                    canReconnect,
                    exitCode: -1
                };
            }

            const buffer = this.getTerminalBufferText(session);

            // Look for end marker with exit code pattern (complete marker)
            // End marker format: __MCP_END_<timestamp>__ <exit_code>
            const endPattern = new RegExp(`${endMarker}\\s+(-?\\d+)`, 'm');
            const endMatch = buffer.match(endPattern);

            if (endMatch) {
                // Found complete end marker with exit code
                const endIndex = buffer.indexOf(endMatch[0]);
                const startIndex = buffer.lastIndexOf(startMarker, endIndex);

                if (startIndex !== -1 && startIndex < endIndex) {
                    // Extract output between markers
                    let output = buffer.substring(startIndex + startMarker.length, endIndex).trim();

                    // Remove command echo (first line often contains the wrapped command)
                    // Look for the start marker echo line and skip it
                    const lines = output.split('\n');
                    if (lines.length > 0 && lines[0].includes(startMarker.slice(0, 10))) {
                        lines.shift();
                        output = lines.join('\n').trim();
                    }

                    const exitCode = parseInt(endMatch[1], 10);

                    return {
                        success: exitCode === 0,
                        output,
                        exitCode
                    };
                } else if (startIndex === -1) {
                    // Start marker not found, but End marker IS found.
                    // This likely means the output was too long and the start marker scrolled off the buffer.
                    // We should return what we have instead of hanging.
                    this.logger.warn(`[waitForCommandOutput] Start marker not found, but end marker found. Output likely truncated. Session: ${session.sessionId}`);

                    let output = buffer.substring(0, endIndex).trim();
                    const exitCode = parseInt(endMatch[1], 10);

                    // Add a warning note to the output so the user/LLM knows it's truncated
                    output = `[MCP Warning: Output truncated, start marker missing]\n${output}`;

                    return {
                        success: exitCode === 0,
                        output,
                        exitCode
                    };
                }
            }

            // The shell never ran our wrapper (e.g. a router CLI with a POSIX-looking prompt)
            if (prompt) {
                const { tail, idleFor } = idle();
                const rejected = this.checkWrapperRejected(session, startMarker, prompt, tail, idleFor);
                if (rejected) {
                    return rejected;
                }
            }

            // Wait between checks (configurable via Settings → MCP → Timing)
            await new Promise(resolve => setTimeout(resolve, pollInterval));
        }

        if (isAborted()) {
            return { success: false, output: '', error: 'Command aborted', aborted: true };
        }

        // On timeout, return partial output if start marker found
        const buffer = this.getTerminalBufferText(session);
        const startIndex = buffer.lastIndexOf(startMarker);
        if (startIndex !== -1) {
            let partialOutput = buffer.substring(startIndex + startMarker.length).trim();

            // Clean up command echo
            const lines = partialOutput.split('\n');
            if (lines.length > 0 && lines[0].includes('&&')) {
                lines.shift();
                partialOutput = lines.join('\n').trim();
            }

            return {
                success: false,
                output: partialOutput,
                error: 'Command timeout (partial output captured)',
                exitCode: -1,
                timedOut: true
            };
        }

        return { success: false, output: '', error: 'Command timeout', timedOut: true };
    }
    /**
     * Wait for command output using Stream Capture (Observable)
     * This bypasses the terminal buffer limit and works for huge outputs
     */
    private async waitForCommandOutputViaStream(
        outputStream$: ReplaySubject<string>,
        startMarker: string,
        endMarker: string,
        timeout: number,
        isAborted: () => boolean,
        session: TerminalSessionWithTab,
        prompt?: PromptContext
    ): Promise<CommandResult> {
        let buffer = '';
        const idle = this.createIdleTracker(session);
        // eslint-disable-next-line prefer-const
        let subscription: Subscription;

        return new Promise<CommandResult>((resolve) => {
            let resolved = false; // Prevent double resolution

            const timeoutId = setTimeout(() => {
                if (resolved) return;
                resolved = true;
                cleanup();
                if (isAborted()) {
                    resolve({ success: false, output: '', error: 'Command aborted', aborted: true });
                    return;
                }
                // Timeout logic
                const startIndex = buffer.lastIndexOf(startMarker);
                if (startIndex !== -1) {
                    let partialOutput = buffer.substring(startIndex + startMarker.length).trim();
                    // Clean echo
                    const lines = partialOutput.split('\n');
                    if (lines.length > 0 && lines[0].includes('&&')) {
                        lines.shift();
                        partialOutput = lines.join('\n').trim();
                    }
                    resolve({
                        success: false,
                        output: partialOutput,
                        error: 'Command timeout (partial output captured via stream)',
                        exitCode: -1,
                        timedOut: true
                    });
                } else {
                    resolve({ success: false, output: '', error: 'Command timeout', timedOut: true });
                }
            }, timeout);

            // Health check for session disconnect (check every 500ms)
            // NOTE: tab.destroyed is a Subject<void>, NOT a boolean! Only check session.open
            const healthCheckId = setInterval(() => {
                if (resolved) {
                    clearInterval(healthCheckId);
                    return;
                }
                if (isAborted()) {
                    resolved = true;
                    cleanup();
                    resolve({ success: false, output: '', error: 'Command aborted', aborted: true });
                    return;
                }
                const tabAny = session.tab as any;
                const sessionObj = tabAny.session;
                if (sessionObj && sessionObj.open === false) {
                    this.logger.warn(`[StreamCapture] Session ${session.sessionId} disconnected: session.open=false`);
                    resolved = true;
                    cleanup();
                    const canReconnect = typeof tabAny.reconnect === 'function';
                    resolve({
                        success: false,
                        output: '',
                        error: canReconnect
                            ? "Session is closed ('Press any key to reconnect'). Use reconnect_session to reconnect."
                            : 'Session disconnected during execution',
                        canReconnect,
                        exitCode: -1
                    });
                    return;
                }
                if (prompt) {
                    const { tail, idleFor } = idle();
                    const rejected = this.checkWrapperRejected(session, startMarker, prompt, tail, idleFor);
                    if (rejected) {
                        resolved = true;
                        cleanup();
                        resolve(rejected);
                    }
                }
            }, 500);

            const cleanup = () => {
                clearTimeout(timeoutId);
                clearInterval(healthCheckId);
                if (subscription) {
                    subscription.unsubscribe();
                }
            };

            subscription = outputStream$.subscribe({
                next: (data) => {
                    if (resolved) return;

                    if (isAborted()) {
                        resolved = true;
                        cleanup();
                        resolve({ success: false, output: '', error: 'Command aborted', aborted: true });
                        return;
                    }

                    buffer += data;

                    // Look for end marker
                    const endPattern = new RegExp(`${endMarker}\\s+(-?\\d+)`, 'm');
                    const endMatch = buffer.match(endPattern);

                    if (endMatch) {
                        resolved = true;
                        cleanup();
                        const endIndex = buffer.indexOf(endMatch[0]);
                        const startIndex = buffer.lastIndexOf(startMarker, endIndex);

                        let output = '';
                        if (startIndex !== -1) {
                            output = buffer.substring(startIndex + startMarker.length, endIndex).trim();
                        } else {
                            // Should not happen with ReplaySubject, but safe fallback
                            this.logger.warn(`[StreamCapture] Start marker missing but end marker found. Output truncated?`);
                            output = buffer.substring(0, endIndex).trim();
                        }

                        // Remove command echo
                        const lines = output.split('\n');
                        if (lines.length > 0 && lines[0].includes(startMarker.slice(0, 10))) {
                            lines.shift();
                            output = lines.join('\n').trim();
                        } else if (lines.length > 0 && lines[0].includes('&&')) { // Fallback check
                            lines.shift();
                            output = lines.join('\n').trim();
                        }

                        const exitCode = parseInt(endMatch[1], 10);
                        resolve({
                            success: exitCode === 0,
                            output,
                            exitCode
                        });
                    }
                },
                error: (err) => {
                    if (resolved) return;
                    resolved = true;
                    cleanup();
                    resolve({ success: false, output: '', error: `Stream error: ${err.message}` });
                }
            });
        });
    }
}
