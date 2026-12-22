import type { ExecRule } from '../tools/execDrivers';
import type { AccessRule } from '../utils/accessRules';
import type { ClientStyle } from '../utils/clientIdentity';

/**
 * MCP Tool definition interface
 */
export interface McpTool {
    name: string;
    description: string;
    schema: Record<string, any>;
    handler: (params: any, context: any) => Promise<any>;
}

/**
 * Tool category interface for grouping related tools
 */
export interface ToolCategory {
    name: string;
    mcpTools: McpTool[];
}

/**
 * Terminal session information
 */
export interface TerminalSession {
    id: number;
    title: string;
    type: string;
    isActive: boolean;
}

/**
 * Command execution result
 */
export interface CommandResult {
    success: boolean;
    output: string;
    exitCode?: number | null;
    error?: string;
    outputId?: string;
    totalLines?: number;
    canReconnect?: boolean;
    /** Raw/template/OSC 133 modes may not know the exit code (exitCode is null then) */
    exitCodeKnown?: boolean;
    /** The shell printed no start marker; the command may not have run */
    wrapperRejected?: boolean;
    /** Raw mode stopped at a pager prompt such as --More-- */
    pagerDetected?: boolean;
    /** cmd.exe wrapper was rejected by the PowerShell parser and the command was re-sent as PowerShell */
    retried?: boolean;
    /** The wait ended because the server-side timeout elapsed */
    timedOut?: boolean;
    /** Ctrl+C was sent to a shell-like session after the timeout */
    abortedOnTimeout?: boolean;
    /** The wait was stopped by abort_command or MCP client cancellation */
    aborted?: boolean;
    /** The user pressed Stop on the terminal's AI activity chip */
    stoppedByUser?: boolean;
    hint?: string;
}

/**
 * Active command tracking
 */
export interface ActiveCommand {
    tabId: number;
    command: string;
    timestamp: number;
    startMarker: string;
    endMarker: string;
    abort: () => void;
}

/**
 * MCP Configuration
 * Mirrors the defaults defined in McpConfigProvider (config.store.mcp)
 */
export interface McpConfig {
    port: number;
    host: string;
    /** Interface to bind. 127.0.0.1 (default), a specific IPv4 address, or 0.0.0.0 */
    bindAddress: string;
    /** Extra DNS names accepted in Host/Origin headers besides loopback and IP literals (PR #21) */
    allowedHostnames?: string[];
    enableLogging: boolean;
    startOnBoot: boolean;
    logLevel: 'debug' | 'info' | 'warn' | 'error';
    pairProgrammingMode: {
        enabled: boolean;
        showConfirmationDialog: boolean;
        confirmationSound: boolean;
        // Gate sensitive SFTP operations; send_input follows showConfirmationDialog
        confirmFileOperations: boolean;
        autoFocusTerminal: boolean;
    };
    timing: {
        pollInterval: number;
        initialDelay: number;
        sessionStableChecks: number;
        sessionPollInterval: number;
    };
    sessionTracking: {
        useStableIds: boolean;
        includeProfileInfo: boolean;
        includePid: boolean;
        includeCwd: boolean;
    };
    backgroundExecution: {
        enabled: boolean;
        /** Start tabs restored at startup without switching to them (Issue #18) */
        wakeRestoredTabs?: boolean;
    };
    directToolApi: {
        enabled: boolean;
    };
    sftp: {
        enabled: boolean;
        maxFileSize: number;
        maxUploadSize: number;
        maxDownloadSize: number;
        timeout: number;
    };
    environmentDetection: {
        enabled: boolean;
        useEnhancedHeuristics: boolean;
        mode: 'heuristic' | 'active';
    };
    authentication: {
        enabled: boolean;
        apiKeys: McpApiKey[];
    };
    /** exec_command rules per tab/profile (Issue #18) */
    execRules?: ExecRule[];
    /** Send Ctrl+C when exec_command times out in shell-like modes (default false) */
    autoAbortOnTimeout?: boolean;
    useStreamCapture?: boolean; // Experimental mode to fix output truncation
    /** Close Streamable HTTP sessions idle this long (no open stream, no requests); 0 = never */
    sessionIdleMinutes?: number;
    /** AI activity indicators on terminal tabs (Issue #22) */
    activity?: {
        showIndicators?: boolean;
        groupTabs?: boolean;
        tabStyle?: 'ring' | 'fill' | 'line' | 'number';
        animate?: boolean;
        terminalChip?: 'always' | 'busy' | 'never';
        frame?: boolean;
        clients?: ClientStyle[];
        lockInput?: boolean;
        recentSeconds?: number;
        dockBadge?: boolean;
    };
    /** Let Tabby ask before AI closes a busy tab: all but those AI opened (default), always, never */
    closeConfirmation?: 'others' | 'always' | 'never';
    /** Introduce new features once after an update */
    showGuide?: boolean;
    /** Which terminals AI clients may see and use (Issue #22) */
    tabAccess?: {
        mode?: 'all' | 'allowed';
        rules?: AccessRule[];
        separateClients?: boolean;
    };
    /** Internal loopback handover secret; generated lazily and never exposed by MCP endpoints */
    serverControlToken?: string;
}

export interface McpApiKey {
    id: string;
    name: string;
    keyHash: string;
    keyPrefix: string;
    createdAt: string;
    lastUsedAt?: string;
    revokedAt?: string;
}

/**
 * Command history entry
 */
export interface CommandHistoryEntry {
    id: string;
    tabId: number;
    command: string;
    timestamp: number;
    status: 'running' | 'completed' | 'aborted' | 'error';
    output?: string;
    exitCode?: number;
}

/**
 * Log entry
 */
export interface LogEntry {
    timestamp: Date;
    level: 'debug' | 'info' | 'warn' | 'error';
    message: string;
    context?: any;
}

/**
 * Enhanced terminal session with stable ID and metadata
 */
export interface EnhancedTerminalSession {
    sessionId: string;       // Stable unique ID (UUID)
    tabIndex: number;        // Array index (may change if tabs are reordered)
    title: string;
    type: string;
    isActive: boolean;
    hasActiveCommand: boolean;
    profile?: {
        id: string;
        name: string;
        type: string;
    };
    pid?: number;            // Process ID if available
    cwd?: string;            // Current working directory if available
}

/**
 * Session locator for flexible session targeting
 * Priority: sessionId > tabIndex > title > profileName
 */
export interface SessionLocator {
    sessionId?: string;      // Stable session ID (recommended)
    tabIndex?: number;       // Tab index (legacy, may change)
    title?: string;          // Match by title (partial, case-insensitive)
    profileName?: string;    // Match by profile name (partial, case-insensitive)
}

/**
 * SFTP file/directory information
 */
export interface SFTPFileInfo {
    name: string;
    path: string;
    isDirectory: boolean;
    size: number;
    modifiedTime: string;
    permissions: string;
}

/**
 * SFTP operation result
 */
export interface SFTPResult {
    success: boolean;
    message?: string;
    error?: string;
    files?: SFTPFileInfo[];
    localPath?: string;
    remotePath?: string;
}
