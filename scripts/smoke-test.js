#!/usr/bin/env node

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const listFiles = (relativeDir, extension) => fs.readdirSync(path.join(root, relativeDir), { withFileTypes: true })
    .flatMap(entry => {
        const relativePath = path.join(relativeDir, entry.name);
        if (entry.isDirectory()) return listFiles(relativePath, extension);
        return entry.name.endsWith(extension) ? [relativePath] : [];
    });
const componentFiles = () => listFiles('src/components', '.ts');

function testToolCount() {
    const files = [
        'src/tools/terminal.ts',
        'src/tools/tabManagement.ts',
        'src/tools/sftp.ts'
    ];
    const counts = files.map(file => (read(file).match(/this\.registerTool\(/g) || []).length);
    assert.deepEqual(counts, [10, 15, 12], 'Unexpected tool count per category');
    assert.equal(counts.reduce((sum, count) => sum + count, 0), 37, 'Expected 37 registered MCP tools');
}

function testNoBlockingBrowserDialogs() {
    const sourceFiles = [
        ...componentFiles(),
        'src/services/dialog.service.ts',
        'src/tools/terminal.ts',
        'src/tools/sftp.ts'
    ];
    for (const file of sourceFiles) {
        const executableLines = read(file)
            .split('\n')
            .filter(line => {
                const trimmed = line.trimStart();
                return !trimmed.startsWith('//') && !trimmed.startsWith('*');
            })
            .join('\n');
        assert.equal(/\bconfirm\s*\(/.test(executableLines), false, `${file} must not use native confirm()`);
        assert.equal(/\balert\s*\(/.test(executableLines), false, `${file} must not use native alert()`);
    }
}

function testLegacySseParsedBody() {
    const source = read('src/services/mcpService.ts');
    assert.match(
        source,
        /handlePostMessage\(req,\s*res,\s*req\.body\)/,
        'Legacy SSE must pass the body already parsed by express.json()'
    );
    assert.match(read('src/services/mcpConfigProvider.ts'), /bindAddress: '127\.0\.0\.1'/, 'Loopback must stay the default listen address');
    assert.match(source, /server\.listen\(serverPort,\s*bindAddress/, 'Listen address must come from configuration');
    assert.equal(/server\.listen\(serverPort\)/.test(source), false, 'The server must not listen on every interface by default');
    assert.match(source, /this\.checkOrigin\(req,\s*res\)/, 'MCP endpoints must validate Origin');
}

function testTransportAndLifecycleGuards() {
    const source = read('src/services/mcpService.ts');
    assert.match(
        source,
        /req\.method === 'GET' \|\| req\.method === 'DELETE'[\s\S]*transport\.handleRequest\(req, res\)/,
        'Streamable HTTP GET and DELETE must be delegated to the SDK transport'
    );
    assert.match(source, /this\.checkHost\(req, res\)/, 'All HTTP routes must validate the Host header');
    assert.match(source, /private startPromise\?: Promise<void>/, 'Concurrent starts must share one pending promise');
    assert.match(source, /private lifecycleGeneration = 0/, 'Stop must be able to cancel an in-flight start');
}

function testApprovalAndCancellationGuards() {
    const dialog = read('src/services/dialog.service.ts');
    assert.equal(dialog.includes('preview.slice(0, 2000)'), false, 'Approval previews must not hide payload suffixes');
    assert.match(dialog, /requestOsAttention\(\)/, 'Approval dialogs must request OS attention when shown in the background');
    assert.match(dialog, /flashFrame/, 'Windows/Linux attention must use Tabby flashFrame');
    assert.match(dialog, /bounce\('critical'\)/, 'macOS attention must bounce the Dock until focused');
    assert.match(dialog, /bringToFront\(\)/, 'Windows/Linux must bring the window forward for pending approval');
    assert.match(dialog, /Platform\.macOS/, 'macOS must not steal focus when requesting Dock attention');

    const terminal = read('src/tools/terminal.ts');
    const sendInput = terminal.slice(
        terminal.indexOf("name: 'send_input'"),
        terminal.indexOf("name: 'submit_keyboard_interactive_response'")
    );
    assert.equal(sendInput.includes('confirmFileOperations'), false, 'send_input approval must not depend on the SFTP confirmation option');
    assert.match(sendInput, /JSON\.stringify\(processedInput\)/, 'send_input must show the decoded terminal input');
    const keyboardInteractive = terminal.slice(
        terminal.indexOf("name: 'submit_keyboard_interactive_response'"),
        terminal.indexOf("name: 'reconnect_session'")
    );
    assert.match(
        keyboardInteractive,
        /showOperationConfirmation\([\s\S]*'submit_keyboard_interactive_response'/,
        'keyboard-interactive authentication must require Pair Programming confirmation'
    );
    assert.match(
        keyboardInteractive,
        /`\$\{providedResponses\.length\} keyboard-interactive response\(s\)`/,
        'keyboard-interactive confirmation must show only the response count'
    );
    assert.equal(
        keyboardInteractive.includes('submit:'),
        false,
        'keyboard-interactive responses must not remain staged without submission'
    );
    assert.match(terminal, /createReconnectSessionTool/, 'reconnect_session tool must be implemented');
    assert.match(terminal, /tabAny\.reconnect\(\)/, 'reconnect must call Tabby tab.reconnect()');
    assert.equal(/else; printf 'shell'; end; end/.test(terminal), false, 'fish probe must close its if chain exactly once');

    const sftp = read('src/tools/sftp.ts');
    assert.match(sftp, /cancelRequested: boolean/, 'Transfers must retain cancellation requested during setup');
    assert.equal(sftp.includes('sftpSession.end()'), false, 'Cancelling one transfer must not close the shared SFTP session');
    assert.match(sftp, /delete \(sshSession as any\)\.sftp/, 'SFTP invalidation must clear Tabby internal sftp wrapper');
    assert.match(sftp, /executeWithSftp/, 'SFTP operations must support auto-recovery on stale channels');
}

function testAuthenticationAndDialogDismissal() {
    const service = read('src/services/mcpService.ts');
    assert.match(service, /this\.authenticateRequest\(req, res\)/, 'MCP HTTP routes must pass API key authentication');
    assert.match(service, /getBindAddress\(\) !== '127\.0\.0\.1'/, 'Non-loopback binds must require an API key');
    assert.equal(/host: '127\.0\.0\.1'/.test(service), false, 'Instance handover must reach a specific bind address, not only loopback');
    const auth = read('src/services/mcpAuthentication.service.ts');
    assert.match(auth, /timingSafeEqual/, 'API key comparison must be constant time');
    assert.match(read('src/services/mcpConfigProvider.ts'), /confirmationSound: false/, 'Confirmation sound must stay opt-in');

    const dialog = read('src/services/dialog.service.ts');
    const keyHandler = dialog.slice(dialog.indexOf('const onKeyDown'), dialog.indexOf("rejectBtn.addEventListener('click'"));
    assert.equal(keyHandler.includes('finish('), false, 'Escape must not resolve a pending approval');
    const backdrop = dialog.slice(dialog.indexOf("overlay.addEventListener('mousedown'"), dialog.indexOf("document.addEventListener('keydown'"));
    assert.equal(backdrop.includes('finish('), false, 'Backdrop clicks must not resolve a pending approval');
}

function testShellAwareExecution() {
    const terminal = read('src/tools/terminal.ts');
    const exec = terminal.slice(terminal.indexOf("name: 'exec_command'"), terminal.indexOf('private resolveExecPlan('));
    assert.match(exec, /this\.resolveExecPlan\(session, params\)/, 'exec_command must resolve a per-session execution plan');
    assert.match(exec, /shell: z\.enum\(SHELL_OVERRIDES/, 'exec_command must accept a shell override');
    const runner = terminal.slice(terminal.indexOf('private async runPlannedCommand('), terminal.indexOf('private isTerminalReady('));
    assert.match(runner, /isPosixMode\(plan\.mode\)[\s\S]*getWrappedCommand\(command, startMarker, endMarker, plan\.mode\)/,
        'POSIX shells must keep the existing wrapper');
    const probe = terminal.slice(terminal.indexOf('private async detectActiveShellEnvironment'), terminal.indexOf('private createGetTerminalBufferTool'));
    assert.match(probe, /!isPosixMode\(plan\.mode\)/, 'Active environment probes must not be typed into non-POSIX shells');
    assert.match(read('src/services/mcpConfigProvider.ts'), /execRules: \[\]/, 'Execution rules must default to auto detection only');
    assert.match(exec, /isPowerShellParseError\(result\.output \|\| ''\)/, 'cmd.exe wrapper may only be retried after a PowerShell parse error');
    assert.match(exec, /plan\.mode === 'cmd' && plan\.auto/, 'Only auto-detected cmd.exe plans are retried');
}

function testRestoredTabsAndQuickConnect() {
    const terminal = read('src/tools/terminal.ts');
    const exec = terminal.slice(terminal.indexOf("name: 'exec_command'"), terminal.indexOf('private resolveExecPlan('));
    assert.match(exec, /ensureTerminalReady\(session, !backgroundMode && autoFocus\)/, 'exec_command must start or report restored tabs');
    const sendInput = terminal.slice(terminal.indexOf("name: 'send_input'"), terminal.indexOf("name: 'submit_keyboard_interactive_response'"));
    assert.match(sendInput, /ensureTerminalReady\(session, false\)/, 'send_input must not type into an unstarted tab');
    const buffer = terminal.slice(terminal.indexOf("name: 'get_terminal_buffer'"), terminal.indexOf('private createAbortCommandTool'));
    assert.match(buffer, /terminalNotReady: true/, 'get_terminal_buffer must report unstarted tabs instead of empty output');
    assert.equal(/ensureTerminalReady/.test(buffer), false, 'Reading a buffer must never start a session');
    assert.match(read('src/services/mcpConfigProvider.ts'), /wakeRestoredTabs: false/, 'Background start of restored tabs must be opt-in');
    const tabs = read('src/tools/tabManagement.ts');
    assert.match(tabs, /supportsQuickConnect === undefined && typeof provider\.quickConnect === 'function'/,
        'quick_connect must find providers on Tabby versions without supportsQuickConnect');
}

function testTranslations() {
    const en = JSON.parse(read('src/i18n/en-US.json'));
    const zh = JSON.parse(read('src/i18n/zh-CN.json'));
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), 'English and Chinese translation keys must match');

    const translatedSources = [
        ...componentFiles().map(read),
        read('src/services/dialog.service.ts'),
        read('src/services/mcpActivity.service.ts')
    ].join('\n');
    const usedKeys = new Set([
        ...Array.from(translatedSources.matchAll(/\bt\('([^']+)'/g), match => match[1]),
        ...Array.from(translatedSources.matchAll(/(?:label|desc): '(mcp\.[^']+)'/g), match => match[1])
    ]);
    for (const key of usedKeys) {
        assert.ok(en[key], `Missing English translation: ${key}`);
        assert.ok(zh[key], `Missing Chinese translation: ${key}`);
    }

    const i18nService = read('src/services/i18n.service.ts');
    assert.match(
        i18nService,
        /config\.store\?\.language/,
        'i18n initialization must tolerate ConfigService.store not being ready yet'
    );
}

function testSettingsCoverAllOptions() {
    // Every option the settings page offered before the 1.10 redesign must still be editable,
    // under the same config key, so existing users never have to migrate anything.
    const ui = componentFiles().map(read).join('\n');
    const bindings = [
        'ctx.mcp.port', 'bindAddress', 'allowedHostnames', 'ctx.mcp.startOnBoot', 'authentication.enabled',
        'pp.enabled', 'pp.showConfirmationDialog', 'pp.confirmFileOperations', 'pp.confirmationSound',
        'pairProgrammingMode.autoFocusTerminal', 'backgroundExecution.enabled', 'backgroundExecution.wakeRestoredTabs',
        'ctx.mcp.autoAbortOnTimeout', 'mcp.execRules', 'environmentDetection.enabled',
        'environmentDetection.useEnhancedHeuristics', 'environmentDetection.mode', 'ctx.mcp.useStreamCapture',
        'sftp.enabled', "'maxFileSize'", "'maxUploadSize'", "'maxDownloadSize'", 'sftp.timeout',
        "'useStableIds'", "'includeProfileInfo'", "'includePid'", "'includeCwd'",
        "'pollInterval'", "'initialDelay'", "'sessionStableChecks'", "'sessionPollInterval'",
        'ctx.mcp.enableLogging', 'ctx.mcp.logLevel', 'createApiKey', 'revokeApiKey',
        'activity.showIndicators', 'activity.lockInput', 'activity.recentSeconds', 'activity.dockBadge',
        'ctx.mcp.sessionIdleMinutes'
    ];
    for (const binding of bindings) {
        assert.ok(ui.includes(binding), `Settings UI must still edit ${binding}`);
    }
    const shell = read('src/components/mcpSettingsTab.component.ts');
    assert.match(shell, /providers: \[McpSettingsContext\]/, 'Each settings tab needs its own context instance');
    for (const component of componentFiles()) {
        const lines = read(component).split('\n').length;
        assert.ok(lines <= 500, `${component} has ${lines} lines (limit 500)`);
    }
}

function testMultiClientSafety() {
    const terminal = read('src/tools/terminal.ts');
    assert.equal(/session\.tab\.sendInput\(/.test(terminal), false, 'Terminal writes must go through McpActivityService.send');
    const exec = terminal.slice(terminal.indexOf("name: 'exec_command'"), terminal.indexOf('private resolveExecPlan('));
    assert.match(exec, /this\.activity\.acquire\(/, 'exec_command must take the terminal before typing');
    assert.match(exec, /lease\?\.release\(\)/, 'exec_command must release the terminal in finally');
    const provider = read('src/services/mcpConfigProvider.ts');
    assert.match(provider, /lockInput: false/, 'Input lock must stay opt-in');
    assert.match(provider, /sessionIdleMinutes: 10/, 'Idle client sessions must be released by default');
    const service = read('src/services/mcpService.ts');
    assert.match(service, /openStreamableSession\(sessionId, req, !initializeRequest\)/, 'Unknown sessions must be resumed, not rejected');
}

function testPinnedSdkAndLockfile() {
    const packageJson = JSON.parse(read('package.json'));
    const lockfile = JSON.parse(read('package-lock.json'));
    assert.equal(packageJson.devDependencies['@modelcontextprotocol/sdk'], '1.32.2', 'MCP SDK must be pinned');
    assert.equal(
        lockfile.packages['node_modules/@modelcontextprotocol/sdk'].version,
        '1.32.2',
        'Lockfile MCP SDK version must match package.json'
    );
    const sdkDependencies = lockfile.packages['node_modules/@modelcontextprotocol/sdk'].dependencies;
    for (const dependency of Object.keys(sdkDependencies)) {
        assert.ok(lockfile.packages[`node_modules/${dependency}`], `Missing SDK dependency lock entry: ${dependency}`);
    }
    assert.ok(packageJson.files.includes('scripts/stdio-bridge.js'), 'The published package must include the STDIO bridge');
    // MCP 2026-07-28 is served by the SDK v2 packages; they need zod >= 4.2 to keep parameter descriptions.
    for (const [name, version] of [['@modelcontextprotocol/server', '2.5.0'], ['@modelcontextprotocol/node', '2.1.2']]) {
        assert.equal(packageJson.devDependencies[name], version, `${name} must be pinned`);
        assert.equal(lockfile.packages[`node_modules/${name}`].version, version, `Lockfile ${name} must match package.json`);
    }
    assert.match(packageJson.devDependencies.zod, /^\^4\.([2-9]|\d{2,})/, 'zod must be >= 4.2 for SDK v2 schemas');
    const service = read('src/services/mcpService.ts');
    assert.match(service, /modern\.accepts\(req, req\.body\)/, '/mcp must route 2026-07-28 requests to the SDK v2 handler');
    assert.match(read('src/services/modernEndpoint.ts'), /legacy: 'reject'/, '2025-era traffic must stay on the session wiring');
}

function testBridgeSyntax() {
    new vm.Script(read('scripts/stdio-bridge.js'), { filename: 'scripts/stdio-bridge.js' });
}

function testTimeoutAutoAbort() {
    const terminal = read('src/tools/terminal.ts');
    const exec = terminal.slice(terminal.indexOf("name: 'exec_command'"), terminal.indexOf('private resolveExecPlan('));
    assert.match(exec, /onTimeout: z\.enum\(\['abort', 'leave'\]\)/, 'exec_command must accept an onTimeout override');
    assert.match(exec, /autoAbortOnTimeout/, 'exec_command must read the global autoAbortOnTimeout setting');
    assert.match(exec, /context\?\.signal/, 'exec_command must observe the MCP cancellation signal');
    assert.match(exec, /stopRemoteCommand\(session, plan\.mode/, 'exec_command must stop shell-like commands when the wait ends');
    assert.match(terminal, /sendCtrlC\(session\)/, 'exec_command must send Ctrl+C when interrupting');

    assert.match(read('src/services/mcpConfigProvider.ts'), /autoAbortOnTimeout: false/, 'Auto-abort must stay opt-in so long commands are not interrupted');
    assert.match(read('src/types/types.ts'), /timedOut\?: boolean/, 'CommandResult must report timedOut');
    assert.match(read('src/types/types.ts'), /abortedOnTimeout\?: boolean/, 'CommandResult must report abortedOnTimeout');

    const timedOutSites = (terminal.match(/timedOut: true/g) || []).length;
    assert.equal(timedOutSites, 7, `Every timeout result must set timedOut (found ${timedOutSites})`);
}

const tests = [
    ['tool count', testToolCount],
    ['non-blocking dialogs', testNoBlockingBrowserDialogs],
    ['legacy SSE parsed body', testLegacySseParsedBody],
    ['transport and lifecycle guards', testTransportAndLifecycleGuards],
    ['approval and cancellation guards', testApprovalAndCancellationGuards],
    ['authentication and dialog dismissal', testAuthenticationAndDialogDismissal],
    ['shell-aware execution', testShellAwareExecution],
    ['restored tabs and quick connect', testRestoredTabsAndQuickConnect],
    ['translation parity', testTranslations],
    ['settings cover every option', testSettingsCoverAllOptions],
    ['multi-client safety', testMultiClientSafety],
    ['pinned MCP SDK', testPinnedSdkAndLockfile],
    ['timeout auto-abort', testTimeoutAutoAbort],
    ['stdio bridge syntax', testBridgeSyntax]
];

for (const [name, test] of tests) {
    test();
    process.stdout.write(`✓ ${name}\n`);
}

process.stdout.write(`All ${tests.length} smoke checks passed.\n`);
