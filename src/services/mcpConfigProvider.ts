import { Injectable } from '@angular/core';
import { ConfigProvider } from 'tabby-core';

/**
 * MCP Configuration Provider - Default settings for the plugin
 */
@Injectable()
export class McpConfigProvider extends ConfigProvider {
    defaults = {
        mcp: {
            port: 3001,
            host: 'http://127.0.0.1:3001',
            bindAddress: '127.0.0.1',
            allowedHostnames: [],
            enableLogging: true,
            startOnBoot: true,
            logLevel: 'info',
            pairProgrammingMode: {
                enabled: true,
                showConfirmationDialog: true,
                confirmationSound: false,
                confirmFileOperations: true, // Require approval for sensitive SFTP operations
                autoFocusTerminal: true
            },
            // Timing configuration (in milliseconds)
            timing: {
                pollInterval: 100,          // How often to check for command output
                initialDelay: 0,            // Delay before starting to poll (0 = no delay)
                sessionStableChecks: 5,     // Number of stable checks for session ready detection
                sessionPollInterval: 200    // Interval for session ready polling
            },
            // Session tracking configuration
            sessionTracking: {
                useStableIds: true,         // Use stable UUIDs for session/tab identification
                includeProfileInfo: true,   // Include profile info in session list
                includePid: true,           // Include process ID in session info
                includeCwd: true            // Include current working directory
            },
            // Background execution mode - allows MCP to run commands without focusing the terminal
            backgroundExecution: {
                enabled: false,             // Default: false (focus terminal for visibility/safety)
                wakeRestoredTabs: false     // Start never-shown restored tabs without switching to them
            },
            // Compatibility/debug endpoint: POST /api/tool/:name (disabled by default)
            directToolApi: {
                enabled: false
            },
            // SFTP configuration (requires tabby-ssh)
            sftp: {
                enabled: true,              // Enable SFTP tools if tabby-ssh is available
                maxFileSize: 1024 * 1024,   // Max file size for read operations (1MB)
                maxUploadSize: 10 * 1024 * 1024 * 1024,   // Default: 10GB
                maxDownloadSize: 10 * 1024 * 1024 * 1024, // Default: 10GB
                timeout: 60000              // SFTP operation timeout in ms
            },
            // Environment detection configuration
            environmentDetection: {
                enabled: false,              // Default off: detection is optional and should not confuse clients unless explicitly enabled
                useEnhancedHeuristics: true, // Normalize ANSI/control sequences and scan recent prompt lines
                mode: 'heuristic'            // heuristic = passive buffer analysis, active = add low-risk probing for shell sessions
            },
            authentication: {
                enabled: false,
                apiKeys: []
            },
            // Send Ctrl+C when exec_command times out in shell-like modes (raw mode is never interrupted).
            // Opt-in: a long command that outlives a short timeout (package install, build) keeps running.
            autoAbortOnTimeout: false,
            // Per tab/profile execution rules for exec_command (Issue #18); empty = auto detection only
            execRules: [],
            // Close Streamable HTTP sessions whose client left without DELETE (no open stream, no
            // requests for this long). A returning client resumes its session transparently. 0 = never.
            sessionIdleMinutes: 10,
            // Show which tabs AI clients are using (Issue #22)
            activity: {
                showIndicators: true,       // frame, status chip and tab progress while an AI command runs
                tabStyle: 'ring',           // AI tabs in the tab bar: 'ring', 'fill', 'line' or 'number' (only the tab number)
                animate: true,              // pulse while a command runs
                terminalChip: 'always',     // client name in the terminal: 'always', 'busy' or 'never'
                frame: true,                // frame around the terminal while a command runs
                clients: [],                // [{ kind: 'claude-code', name?, color?: '#rrggbb' }]
                groupTabs: true,            // keep tabs of one AI client together under a title that folds them
                lockInput: false,           // ignore typing/paste in a tab while an AI command runs there
                recentSeconds: 30,          // keep a quiet "used by" marker after the AI's last action
                dockBadge: true             // macOS Dock / Linux launcher badge with the number of busy tabs
            },
            // Tabby's own question before an AI client closes a tab with an open connection or a running
            // program: 'others' = not for tabs AI opened, 'always', 'never'
            closeConfirmation: 'others',
            showGuide: true,                // introduce new features once after an update
            // Which terminals AI clients may see and use (Issue #22). Single terminals are set from
            // the tab's context menu and saved with the tab.
            tabAccess: {
                separateClients: false,     // an AI client cannot use terminals another one opened
                mode: 'all',                // 'all' or 'allowed' (only allowed terminals and those AI opened)
                rules: []                   // [{ kind: 'profile' | 'group' | 'match', value, name?, access: 'allow' | 'block' }]
            }
        }
    };
}
