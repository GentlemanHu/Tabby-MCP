#!/usr/bin/env node
// Which terminals AI clients may use (Issue #22): the real access service, terminal, tab and
// SFTP tools against a minimal Tabby stand-in.

const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const { Subject } = require('rxjs');

class SplitTabComponent {
    constructor(panes = []) {
        this.panes = panes;
        this.focused = panes[0];
        panes.forEach(pane => { pane.parent = this; });
    }
    get title() { return this.focused?.title; }
    getAllTabs() { return this.panes; }
    getFocusedTab() { return this.focused; }
    focus(pane) { this.focused = pane; }
}
class BaseTerminalTabComponent {
    constructor(title, profile) {
        Object.assign(this, { title, profile, frontend: {}, session: { open: true }, sessionReady: true, typed: [], destroyed$: new Subject() });
    }
    sendInput(data) { this.typed.push(String(data)); }
}
class SSHTabComponent extends BaseTerminalTabComponent { }
class TabRecoveryService {
    async getFullRecoveryToken(tab, options) {
        return tab instanceof SplitTabComponent
            ? { type: 'app:split-tab', children: await Promise.all(tab.panes.map(pane => this.getFullRecoveryToken(pane, options))) }
            : { type: 'app:local-tab', profile: tab.profile, tabTitle: tab.title };
    }
    async recoverTab(token) {
        return { inputs: { title: token.tabTitle, profile: token.profile } };
    }
}

const root = path.resolve(__dirname, '..');
const originalLoad = Module._load;
const decorator = () => () => { };
const mocks = {
    'tabby-core': { SplitTabComponent, TabRecoveryService, TabContextMenuItemProvider: class { } },
    'tabby-terminal': { BaseTerminalTabComponent },
    'tabby-ssh': { SSHTabComponent },
    '@angular/core': { Injectable: () => target => target, Inject: decorator, forwardRef: fn => fn },
    '@xterm/addon-serialize': {},
    'strip-ansi': { __esModule: true, default: text => text }
};
Module._load = function (request, parent, isMain) {
    return mocks[request] || originalLoad.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (module, filename) => {
    module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, experimentalDecorators: true, esModuleInterop: true },
        fileName: filename
    }).outputText, filename);
};

const load = file => require(path.join(root, 'src', file));
const { McpActivityService } = load('services/mcpActivity.service.ts');
const { McpTabAccessService } = load('services/tabAccess.service.ts');
const { compileMatch, decideAccess, describeSubject } = load('utils/accessRules.ts');
const { McpTabAccessMenuProvider } = load('services/tabAccessMenu.ts');
const { McpTabStripService } = load('services/tabStrip.service.ts');
const { clientColor, clientDisplayName, clientGroupKey } = load('utils/clientIdentity.ts');
const { TerminalToolCategory } = load('tools/terminal.ts');
const { TabManagementToolCategory } = load('tools/tabManagement.ts');
const { SFTPToolCategory } = load('tools/sftp.ts');

const PROD = { id: 'ssh:prod', name: 'prod', type: 'ssh', group: 'g-eu', options: { host: 'prod.example.com', user: 'root', port: 22 } };
const GROUPS = [{ id: 'g-all', name: 'Servers' }, { id: 'g-eu', name: 'Europe', parentGroupId: 'g-all' }];
const LOCAL = { id: 'local:zsh', name: 'zsh', type: 'local', options: {} };

function setup(tabAccess) {
    const logger = { debug() { }, info() { }, warn() { }, error() { } };
    const i18n = { t: (key, params) => key + (params ? JSON.stringify(params) : '') };
    const prod = new SSHTabComponent('root@prod', PROD);
    const work = new BaseTerminalTabComponent('work', LOCAL);
    const left = new BaseTerminalTabComponent('left', LOCAL);
    const right = new BaseTerminalTabComponent('right', LOCAL);
    const settings = { title: 'Settings' };
    const app = {
        tabs: [new SplitTabComponent([prod]), new SplitTabComponent([work]), new SplitTabComponent([left, right]), settings],
        tabsChanged$: new Subject(),
        tabOpened$: new Subject(),
        getParentTab: tab => tab.parent || null,
        selectTab(tab) { this.activeTab = tab; },
        asked: [],
        answer: async () => true,
        async closeTab(tab, check) {
            if (check) {
                this.asked.push(tab);
                if (!await this.answer(tab)) return;
            }
            this.tabs = this.tabs.filter(other => other !== tab);
        },
        moveTabToIndex(tab, index) {
            this.tabs.splice(this.tabs.indexOf(tab), 1);
            this.tabs.splice(index, 0, tab);
        },
        async closeAllTabs() { throw new Error('for closing the window only'); },
        nextTab() { this.selectTab(this.tabs[(this.tabs.indexOf(this.activeTab) + 1) % this.tabs.length]); },
        moveSelectedTabLeft() { }
    };
    app.activeTab = app.tabs[0];
    const config = {
        store: {
            appearance: { cycleTabs: true },
            profiles: [PROD],
            groups: GROUPS,
            mcp: { activity: { showIndicators: false, dockBadge: false }, pairProgrammingMode: { enabled: false }, ...(tabAccess === null ? {} : { tabAccess: { mode: 'all', rules: [], ...tabAccess } }) }
        },
        changed$: new Subject(),
        saved: 0,
        async save() { this.saved++; this.changed$.next(); }
    };
    const opened = [];
    const profiles = {
        getProfiles: async () => [PROD, LOCAL],
        getProviders: () => [],
        openNewTabForProfile: async profile => {
            const tab = new BaseTerminalTabComponent(profile.name, profile);
            opened.push(tab);
            app.tabs.push(new SplitTabComponent([tab]));
            return tab;
        }
    };
    const recovery = new TabRecoveryService();
    const activity = new McpActivityService(config, logger, i18n);
    const access = new McpTabAccessService(app, config, { get: () => recovery }, activity, logger);
    const connected = new Set();
    access.start(id => connected.has(id));
    const strip = new McpTabStripService(app, config, activity, access, i18n, {}, { run: fn => fn(), runOutsideAngular: fn => fn() });
    const terminal = new TerminalToolCategory(app, logger, config, {}, activity, access);
    const tabs = new TabManagementToolCategory(app, logger, config, profiles, terminal, activity, access, strip);
    const sftp = new SFTPToolCategory(app, config, logger, terminal, {}, access);
    const call = async (name, args = {}, client = 'Claude Code') => {
        const caller = typeof client === 'string' ? { sessionId: client, name: client } : client;
        const tool = [...terminal.mcpTools, ...tabs.mcpTools, ...sftp.mcpTools].find(item => item.name === name);
        const result = await tool.handler(args, { mcpClient: caller });
        return { data: JSON.parse(result.content[0].text), extra: result.content[1]?.text };
    };
    const id = tab => terminal.getOrCreateSessionId(tab);
    return { app, config, recovery, connected, strip, tabs, sftp, activity, access, call, id, opened, prod, work, left, right, menu: new McpTabAccessMenuProvider(access, activity, strip, i18n) };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('default and pre-1.11 configs: every terminal stays accessible', async () => {
    for (const tabAccess of [undefined, null]) {
        const { call, access, app } = setup(tabAccess);
        const sessions = await call('get_session_list');
        assert.equal(sessions.data.length, 4);
        assert.equal(sessions.extra, undefined);
        const tabs = await call('list_tabs');
        assert.equal(tabs.data.count, 4);
        assert.equal('hiddenTabs' in tabs.data, false);
        assert.ok(app.tabs.every(tab => access.canAccessTab(tab, null)));
    }
});

test('a blocked terminal is hidden and refused by every tool that targets a terminal', async () => {
    const env = setup();
    env.access.setTerminalAccess([env.prod], false);
    const sessions = await env.call('get_session_list');
    assert.deepEqual(sessions.data.map(s => s.title), ['work', 'left', 'right']);
    assert.deepEqual(sessions.data.map(s => s.tabIndex), [1, 2, 3], 'indexes must not shift');
    assert.match(sessions.extra, /^1 more terminal/);

    const target = { sessionId: env.id(env.prod) };
    const calls = [
        ['exec_command', { ...target, command: 'id' }], ['send_input', { ...target, input: 'x' }],
        ['submit_keyboard_interactive_response', { ...target, response: 'x' }], ['reconnect_session', target],
        ['get_terminal_buffer', target], ['abort_command', target], ['focus_pane', target], ['get_session_environment', target],
        ['exec_command', { command: 'id', tabIndex: 0 }], ['exec_command', { command: 'id', title: 'prod' }],
        ['exec_command', { command: 'id', profileName: 'prod' }],
        // Exact targets must not fall through to a later locator
        ['exec_command', { command: 'id', ...target, title: 'work' }],
        ['sftp_list_files', target], ['sftp_read_file', { ...target, path: '/etc/passwd' }], ['sftp_list_files', { tabIndex: 0 }],
        ['sftp_list_files', { title: 'prod' }], ['sftp_list_files', {}],
        ['select_tab', { tabIndex: 0 }], ['close_tab', { title: 'prod' }], ['close_tab', {}], ['duplicate_tab', { tabIndex: 0 }],
        ['move_tab_left', {}], ['split_tab', { direction: 'right' }]
    ];
    for (const [tool, args] of calls) {
        const { data } = await env.call(tool, args);
        assert.equal(data.accessDenied, true, `${tool} ${JSON.stringify(args)} → ${JSON.stringify(data)}`);
        assert.equal(JSON.stringify(data).includes('prod'), false, `${tool} must not leak the title`);
    }
    assert.deepEqual(env.prod.typed, []);
    assert.equal(env.app.tabs.length, 4);
});

test('tab tools leave blocked tabs alone', async () => {
    const env = setup();
    env.access.setTerminalAccess([env.work, env.right], false);
    const tabs = await env.call('list_tabs');
    assert.deepEqual(tabs.data.tabs.map(tab => tab.tabIndex), [0, 3], 'a split with a blocked pane is hidden as a tab');
    assert.equal(tabs.data.hiddenTabs, 2);
    await env.call('next_tab');
    assert.equal(env.app.activeTab, env.app.tabs[3], 'next_tab passes over blocked tabs');
    const closed = await env.call('close_all_tabs');
    assert.equal(closed.data.keptTabs, 2);
    assert.deepEqual(env.app.tabs.map(tab => tab.title), ['work', 'left']);
});

test('closing: tabs AI opened close without a question, the result tells what happened', async () => {
    const env = setup();
    await env.call('open_profile', { profileId: PROD.id, waitForReady: false });
    await env.call('close_tab', { tabIndex: 4 });
    assert.deepEqual([env.app.tabs.length, env.app.asked.length], [4, 0], 'opened by AI: closed at once');

    env.app.answer = async () => false;
    const kept = (await env.call('close_tab', { tabIndex: 0 })).data;
    assert.equal(kept.success, false);
    assert.match(kept.error, /keep the tab open/);
    assert.deepEqual([env.app.tabs.length, env.app.asked.length], [4, 1]);

    env.tabs.closeAnswerWaitMs = 30;
    let answer;
    env.app.answer = () => new Promise(resolve => { answer = resolve; });
    assert.equal((await env.call('close_tab', { tabIndex: 0 })).data.awaitingUser, true, 'must not hang on an open dialog');
    answer(true);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(env.app.tabs.length, 3, 'a late confirmation still closes the tab');

    env.app.tabs[0].effectivelyPinned = true;
    assert.match((await env.call('close_tab', { tabIndex: 0, force: true })).data.error, /pinned/);
    env.app.answer = async () => true;
    const all = (await env.call('close_all_tabs')).data;
    assert.deepEqual([all.success, all.keptTabs, env.app.tabs.length], [false, 1, 1]);
});

const WINDOW_A = { sessionId: 'session-a', name: 'claude-code' };
const WINDOW_B = { sessionId: 'session-b', name: 'claude-code', label: 'claude-code #2' };
const CODEX = { sessionId: 'session-c', name: 'openai-mcp (Codex)' };

test('closing: a tab another AI client opened is not closed without asking', async () => {
    const env = setup();
    env.connected.add('session-a');
    env.app.answer = async () => false;
    const { data } = await env.call('open_profile', { profileId: PROD.id, waitForReady: false }, WINDOW_A);
    assert.equal((await env.call('close_tab', { tabId: data.tabId }, CODEX)).data.success, false);
    assert.equal((await env.call('close_tab', { tabId: data.tabId }, WINDOW_B)).data.success, false, 'another window of the same program');
    await env.call('close_all_tabs', {}, CODEX);
    assert.equal(env.app.asked.filter(tab => tab.panes?.[0] === env.opened[0]).length, 3);
    env.connected.delete('session-a');
    assert.equal((await env.call('close_tab', { tabId: data.tabId }, CODEX)).data.success, false, 'other programs never take over');
    assert.equal((await env.call('close_tab', { tabId: data.tabId }, WINDOW_B)).data.success, true, 'same program after the first one left');
});

test('clients are shared by default and can be kept apart', async () => {
    const env = setup();
    env.connected.add('session-a').add('session-b').add('session-c');
    const mine = (await env.call('open_profile', { profileId: LOCAL.id, waitForReady: false }, WINDOW_A)).data;
    const list = async client => (await env.call('get_session_list', {}, client)).data.map(s => s.sessionId);
    assert.ok((await list(CODEX)).includes(mine.sessionId), 'default: everyone sees it');
    const row = async client => (await env.call('get_session_list', {}, client)).data.find(s => s.sessionId === mine.sessionId).aiActivity;
    assert.deepEqual([(await row(WINDOW_A)).openedByYou, (await row(CODEX)).openedByYou, (await row(CODEX)).openedBy], [true, false, 'claude-code']);

    env.config.store.mcp.tabAccess.separateClients = true;
    assert.ok((await list(WINDOW_A)).includes(mine.sessionId));
    assert.equal((await list(WINDOW_A)).length, 5, 'terminals of the user stay available');
    for (const other of [CODEX, WINDOW_B]) {
        assert.equal((await list(other)).includes(mine.sessionId), false);
        for (const [tool, args] of [['exec_command', { command: 'id' }], ['send_input', { input: 'x' }], ['get_terminal_buffer', {}], ['abort_command', {}], ['focus_pane', {}], ['reconnect_session', {}]]) {
            const { data } = await env.call(tool, { sessionId: mine.sessionId, ...args }, other);
            assert.match(data.error, /another AI client/, tool);
        }
        assert.equal((await env.call('close_tab', { tabId: mine.tabId }, other)).data.accessDenied, true);
        assert.equal((await env.call('list_tabs', {}, other)).data.hiddenTabs, 1);
    }

    const share = async () => (await env.menu.getItems(env.opened[0]))[0].submenu.find(item => item.label === 'mcp.access.menu.share');
    assert.equal((await share()).checked, false);
    (await share()).click();
    assert.ok((await list(CODEX)).includes(mine.sessionId), 'shared by the user');
    (await share()).click();
    assert.equal((await list(CODEX)).includes(mine.sessionId), false);
    assert.equal((await env.menu.getItems(env.work))[0].submenu.length, 2, 'nothing to share on a terminal of the user');

    env.connected.delete('session-a');
    assert.ok((await list({ sessionId: 'session-d', name: 'claude-code' })).includes(mine.sessionId), 'a restarted CLI gets its terminals back');
    assert.equal((await list(CODEX)).includes(mine.sessionId), false);
});

test('new tabs join the tabs of their client; scattered ones can be brought together', async () => {
    const env = setup();
    env.config.store.mcp.activity.showIndicators = true;
    const open = async (client, tabTitle) => (await env.call('open_profile', { profileId: LOCAL.id, waitForReady: false, tabTitle }, client)).data;
    await open(WINDOW_A, 'a1');
    await open(CODEX, 'c1');
    await open(WINDOW_B, 'b1');
    const a2 = await open(WINDOW_A, 'a2');
    const names = () => env.app.tabs.slice(4).map(tab => tab.customTitle);
    assert.deepEqual(names(), ['a1', 'a2', 'c1', 'b1'], 'next to its own, tabs of the user stay where they are');
    assert.equal(a2.tabIndex, 5, 'the result carries the final position');

    env.app.moveTabToIndex(env.app.tabs[5], 7);
    assert.deepEqual(names(), ['a1', 'c1', 'b1', 'a2']);
    const tab = env.app.tabs[7];
    const gather = (await env.menu.getItems(tab))[0].submenu.find(item => /tabs.gather/.test(item.label));
    gather.click();
    assert.deepEqual(names(), ['a1', 'a2', 'c1', 'b1']);
    assert.equal((await env.menu.getItems(tab))[0].submenu.some(item => /tabs.gather/.test(item.label || '')), false);

    env.config.store.mcp.activity.groupTabs = false;
    await open(WINDOW_A, 'a3');
    assert.deepEqual(names(), ['a1', 'a2', 'c1', 'b1', 'a3'], 'switched off: at the end, as Tabby does');
});

test('a name given by AI shows on the tab but does not satisfy access rules', async () => {
    const env = setup({ mode: 'allowed', rules: [{ kind: 'match', value: 'trusted', access: 'allow' }] });
    await env.call('open_profile', { profileId: LOCAL.id, waitForReady: false, tabTitle: '  trusted\n tab ' }, CODEX);
    const tab = env.app.tabs[4];
    assert.equal(tab.customTitle, 'trusted tab');
    delete env.opened[0].mcpOpenedBy;
    assert.equal(env.access.canAccess(env.opened[0], CODEX), false);
    tab.customTitle = 'trusted by me';
    assert.equal(env.access.canAccess(env.opened[0], CODEX), true, 'renamed by the user');
});

test('client names, colors and groups', () => {
    assert.equal(clientDisplayName(WINDOW_A), 'Claude');
    assert.equal(clientDisplayName(WINDOW_B), 'Claude 2');
    assert.equal(clientDisplayName(CODEX), 'Codex');
    assert.equal(clientDisplayName({ name: 'my-agent', label: 'my-agent #3' }), 'my-agent 3');
    const colors = [WINDOW_A, WINDOW_B, CODEX, { name: 'my-agent' }].map(clientColor);
    assert.equal(new Set(colors).size, 4);
    assert.equal(clientGroupKey({ name: 'openai-mcp' }), clientGroupKey(CODEX), 'one program under two names');
});

test('who opened a terminal is saved with it, but not copied to duplicates', async () => {
    const env = setup({ separateClients: true });
    env.connected.add('session-a');
    await env.call('open_profile', { profileId: LOCAL.id, waitForReady: false }, WINDOW_A);
    const tab = env.app.tabs[4];
    const saved = JSON.parse(JSON.stringify(await env.recovery.getFullRecoveryToken(tab, { includeState: true })));
    assert.equal((await env.recovery.recoverTab(saved.children[0])).inputs.mcpOpenedBy.sessionId, 'session-a');
    const copy = await env.recovery.getFullRecoveryToken(tab);
    assert.equal('mcpOpenedBy' in copy.children[0], false);
    const pending = new SplitTabComponent([]);
    pending._recoveredState = saved;
    assert.equal(env.access.canAccessTab(pending, WINDOW_A), true);
    assert.equal(env.access.canAccessTab(pending, CODEX), false);
    env.config.store.mcp.tabAccess.mode = 'allowed';
    assert.equal(env.access.canAccessTab(pending, WINDOW_A), true, 'still its own after a restart');
});

test('closing: always / never ask, and force', async () => {
    const asks = async (closeConfirmation, args) => {
        const env = setup();
        env.config.store.mcp.closeConfirmation = closeConfirmation;
        const opened = await env.call('open_profile', { profileId: LOCAL.id, waitForReady: false });
        await env.call('close_tab', { tabId: opened.data.tabId, ...args });
        await env.call('close_tab', { tabIndex: 0, ...args });
        assert.equal(env.app.tabs.length, 3);
        return env.app.asked.length;
    };
    assert.equal(await asks(undefined), 1);
    assert.equal(await asks('others', { force: true }), 0);
    assert.equal(await asks('never'), 0);
    assert.equal(await asks('always'), 2);
    assert.equal(await asks('always', { force: true }), 2, 'force cannot override the user');
});

test('"only terminals I allow": allowed terminals and those AI opened', async () => {
    const env = setup({ mode: 'allowed' });
    assert.deepEqual((await env.call('get_session_list')).data, []);
    env.access.setTerminalAccess([env.left], true);
    const opened = await env.call('open_profile', { profileId: LOCAL.id, waitForReady: false });
    assert.equal(opened.data.success, true);
    assert.deepEqual((await env.call('get_session_list')).data.map(s => s.title), ['left', 'zsh']);
    env.access.setTerminalAccess(env.opened, false);
    assert.deepEqual((await env.call('get_session_list')).data.map(s => s.title), ['left']);
});

test('profile rules apply to every terminal, open_profile and quick_connect', async () => {
    const env = setup();
    env.access.setTerminalAccess([env.prod], false);
    env.access.setTerminalAccess([env.prod], true);
    assert.equal(env.prod.mcpAccess, undefined, 'a setting equal to the default is not stored');

    await env.access.setProfileAllowed(PROD, false);
    assert.equal(env.config.saved, 1);
    assert.equal(env.access.canAccess(env.prod, null), false);
    assert.deepEqual((await env.call('list_profiles')).data.profiles.map(p => p.name), ['zsh']);
    assert.equal((await env.call('open_profile', { profileId: PROD.id })).data.accessDenied, true);
    assert.equal((await env.call('quick_connect', { query: 'admin@PROD.example.com:2222' })).data.accessDenied, true);
    assert.equal((await env.call('open_profile', { profileName: 'nope' })).data.availableProfiles.length, 1);
    assert.equal(env.opened.length, 0);

    env.access.setTerminalAccess([env.prod], true);
    assert.equal(env.access.canAccess(env.prod, null), true, 'the terminal setting wins over the profile');
    await env.access.setProfileAllowed(PROD, true);
    await env.access.setProfileAllowed(PROD, false);
    assert.equal(env.access.canAccess(env.prod, null), false, 'a new block also covers terminals allowed one by one');
    env.access.setTerminalAccess([env.prod], true);
    env.access.setTerminalAccess([env.prod], false);
    env.prod.mcpAccess = 'block';
    await env.access.setProfileAllowed(PROD, true);
    assert.equal(env.access.canAccess(env.prod, null), false, 'allowing a profile never lifts a block set on a terminal');
});

test('patterns: text, wildcards, regex and connection types', () => {
    const subject = describeSubject([PROD], GROUPS, ['My tab']);
    const yes = ['prod', 'PROD', 'example.com', '*.example.com', 'root@*', 'root@prod.example.com:22', 'pro?', 'ssh', 'europe', 'servers', 'my tab', '*',
        '/^root@/', '/PROD\\.example/i', '/^ssh$/', '/prod/g', '*:22'];
    const no = ['', '  ', 'staging', '*.example', 'example.*', 'ss', 'admin@*', '/^example/', '/PROD/', 'prod.example.com.evil', 'prodXexample.com', 'local'];
    yes.forEach(pattern => assert.equal(compileMatch(pattern).test(subject), true, pattern));
    no.forEach(pattern => assert.ok(!compileMatch(pattern).test?.(subject), pattern));
    assert.ok(compileMatch('/(/').error);
    assert.equal(compileMatch('/prod/g').test(subject) && compileMatch('/prod/g').test(subject), true);
    assert.equal(compileMatch('*').test(describeSubject([{}], [])), true, 'a lone * covers unnamed terminals');
});

test('rule order: single profile first, then block over allow; broken patterns fail closed', () => {
    const subject = describeSubject([PROD], GROUPS);
    const rule = (kind, value, access) => ({ kind, value, access });
    const decide = (...rules) => decideAccess(rules, subject);
    assert.equal(decide(), undefined);
    assert.equal(decide(rule('group', 'g-all', 'block')), 'block', 'groups cover their subgroups');
    assert.equal(decide(rule('match', 'prod', 'allow'), rule('group', 'g-eu', 'block')), 'block');
    assert.equal(decide(rule('group', 'g-eu', 'allow'), rule('match', '*.example.com', 'block')), 'block');
    assert.equal(decide(rule('match', '*', 'block'), rule('profile', PROD.id, 'allow')), 'allow');
    assert.equal(decide(rule('match', '/(/', 'block')), 'block');
    assert.equal(decide(rule('match', '/(/', 'allow')), undefined);
    assert.equal(decide(rule('match', '', 'block')), undefined, 'an empty row does nothing');
    assert.equal(decide({}, null, rule('other', 'x', 'block')), undefined);
    const loop = [{ id: 'a', name: 'A', parentGroupId: 'b' }, { id: 'b', name: 'B', parentGroupId: 'a' }];
    assert.deepEqual(describeSubject([{ group: 'a' }], loop).groupIds, ['a', 'b'], 'cyclic groups end');
});

test('group and pattern rules reach every tool, new connections included', async () => {
    const env = setup({ rules: [{ kind: 'group', value: 'g-all', access: 'block' }] });
    assert.deepEqual((await env.call('get_session_list')).data.map(s => s.title), ['work', 'left', 'right']);
    assert.equal((await env.call('open_profile', { profileName: 'prod' })).data.accessDenied, true);
    assert.equal((await env.call('sftp_list_files', { sessionId: env.id(env.prod) })).data.accessDenied, true);

    await env.access.setRules([{ kind: 'match', value: '*.internal', access: 'block' }]);
    assert.equal(env.access.canAccess(env.prod, null), true);
    assert.equal((await env.call('quick_connect', { query: 'root@db.internal', waitForReady: false })).data.accessDenied, true, 'hosts without a profile');
    assert.equal((await env.call('quick_connect', { query: 'root@db.public', waitForReady: false })).data.success, true);

    // A tab opened from an old copy of the profile follows its current group
    env.prod.profile = { ...PROD, group: undefined, name: 'old name' };
    await env.access.setRules([{ kind: 'group', value: 'g-eu', access: 'block' }]);
    assert.equal(env.access.canAccess(env.prod, null), false);
});

test('titles set by programs do not count, names given by the user do', async () => {
    const env = setup({ rules: [{ kind: 'match', value: 'secret', access: 'block' }] });
    env.work.title = 'secret';
    assert.equal(env.access.canAccess(env.work, null), true);
    env.app.tabs[1].customTitle = 'My secret tab';
    assert.equal(env.access.canAccess(env.work, null), false);
});

test('"only terminals I allow" with an allow pattern', async () => {
    const env = setup({ mode: 'allowed', rules: [{ kind: 'match', value: 'zsh', access: 'allow' }] });
    assert.deepEqual((await env.call('get_session_list')).data.map(s => s.title), ['work', 'left', 'right']);
    await env.access.setProfileAllowed(LOCAL, true);
    assert.equal(env.access.rules.length, 1, 'no extra rule when the others already agree');
    await env.access.setProfileAllowed(LOCAL, false);
    assert.deepEqual((await env.call('get_session_list')).data, []);
});

test('the setting survives restore, duplicate and split through the recovery token', async () => {
    const env = setup();
    env.access.setTerminalAccess([env.right], false);
    const stored = JSON.parse(JSON.stringify(await env.recovery.getFullRecoveryToken(env.app.tabs[2])));
    assert.equal((await env.recovery.recoverTab(stored.children[1])).inputs.mcpAccess, 'block');
    assert.equal('mcpAccess' in (await env.recovery.recoverTab(stored.children[0])).inputs, false);
    // Restored split whose panes do not exist yet
    const pending = new SplitTabComponent([]);
    pending._recoveredState = stored;
    assert.equal(env.access.canAccessTab(pending, null), false);
    pending._recoveredState = { children: [stored.children[0]] };
    assert.equal(env.access.canAccessTab(pending, null), true);
});

test('withdrawing access ends calls that wait for the terminal', async () => {
    const env = setup();
    const held = await env.activity.acquire(env.work, { client: { sessionId: 'x', name: 'Codex' }, tool: 'exec_command' }, 100);
    const target = { sessionId: env.id(env.work) };
    const exec = env.call('exec_command', { ...target, command: 'id', timeout: 20000 });
    const input = env.call('send_input', { ...target, input: 'x' });
    await new Promise(resolve => setTimeout(resolve, 50));
    env.access.setTerminalAccess([env.work], false);
    assert.equal((await exec).data.accessDenied, true, 'must not wait for the terminal to become free');
    held.lease.release();
    assert.equal((await input).data.accessDenied, true);
    assert.deepEqual(env.work.typed, []);
});

test('without a locator the active terminal is used, not the first one', async () => {
    const env = setup();
    const target = async () => (await env.call('abort_command')).data;
    env.app.selectTab(env.app.tabs[1]);
    assert.equal((await target()).sessionId, env.id(env.work));
    env.app.selectTab(env.app.tabs[2]);
    env.app.tabs[2].focus(env.right);
    assert.equal((await target()).sessionId, env.id(env.right));
    env.app.selectTab(env.app.tabs[3]);
    assert.equal((await target()).sessionId, env.id(env.prod), 'no active terminal: first one, as before');
    env.app.selectTab(env.app.tabs[1]);
    env.access.setTerminalAccess([env.work], false);
    assert.equal((await target()).accessDenied, true, 'never another terminal when the active one is blocked');
});

/** Server files and an SFTP session that works through a transfer in the same steps as Tabby 1.0.238. */
function fakeSftp({ closeMs = 0, refuse, silent = false, more = [] } = {}) {
    const files = new Map(), wait = ms => new Promise(done => setTimeout(done, ms));
    const missing = p => { if (!files.has(p)) throw new Error(`Status(Status { status_code: NoSuchFile, error_message: "${p}" })`); };
    const guard = async (transfer, work) => {
        try { await work(); transfer.close(); } catch (e) { transfer.setStatus(e.message); transfer.cancel(); throw e; }
        if (silent) await new Promise(() => { });
    };
    const session = {
        realpath: async () => '/',
        stat: async p => { missing(p); return { size: files.get(p).length, isDirectory: false }; },
        upload: (p, transfer) => guard(transfer, async () => {
            const temp = p + '.tabby-upload';
            if (refuse === 'open') throw new Error('Permission denied');
            files.set(temp, Buffer.alloc(0));
            for (let part; (part = await transfer.read()).length;) files.set(temp, Buffer.concat([files.get(temp), part]));
            await wait(closeMs);
            if (refuse === 'rename') { files.delete(temp); throw new Error('Quota exceeded'); }
            files.delete(p);
            files.set(p, files.get(temp));
            files.delete(temp);
        }),
        download: (p, transfer) => guard(transfer, async () => {
            if (refuse === 'open') throw new Error('Permission denied');
            missing(p);
            if (files.get(p).length) await transfer.write(files.get(p));
            for (const part of more) { await wait(700); await transfer.write(Buffer.from(part)); }
        })
    };
    return { files, session };
}

async function withSftp(options, run) {
    const env = setup({}), fake = fakeSftp(options), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabby-mcp-sftp-'));
    env.prod.sshSession = { open: true, openSFTP: async () => fake.session };
    env.config.store.mcp.sftp = { enabled: true };
    const sessionId = env.id(env.prod), call = async (name, args) => (await env.call(name, { sessionId, ...args })).data;
    const local = (name, content) => { const file = path.join(dir, name); if (content !== undefined) fs.writeFileSync(file, content); return file; };
    try { await run({ ...fake, env, local, call }); } finally { fs.rmSync(dir, { recursive: true }); }
}

test('SFTP: files of any size arrive, an empty one included', () => withSftp({}, async ({ files, local, call }) => {
    for (const content of ['', 'hello', 'x'.repeat(200000)]) {
        const up = await call('sftp_upload', { localPath: local('a', content), remotePath: '/srv/a' });
        assert.deepEqual([up.success, up.bytesTransferred], [true, content.length]);
        assert.equal(files.get('/srv/a').toString(), content);
        const back = local('b' + content.length), down = await call('sftp_download', { localPath: back, remotePath: '/srv/a' });
        assert.deepEqual([down.success, down.bytesTransferred], [true, content.length]);
        assert.equal(fs.readFileSync(back, 'utf8'), content);
    }
}));

test('SFTP: a refused transfer fails and names the reason (Tabby reports it with setStatus)', () => withSftp({ refuse: 'open' }, async ({ files, local, call }) => {
    files.set('/srv/a', Buffer.from('x'));
    for (const [name, localPath] of [['sftp_upload', local('a', 'x')], ['sftp_download', local('b')]]) {
        const data = await call(name, { localPath, remotePath: '/srv/a' });
        assert.equal(data.success, false);
        assert.match(data.error, /Permission denied/);
    }
    assert.equal(fs.existsSync(local('b')), false);
}));

test('SFTP: an upload counts only when the server has the file, however slow the last steps are', () => withSftp({ closeMs: 1400 }, async ({ files, local, call }) => {
    files.set('/srv/same-size', Buffer.from('old!!'));
    for (const target of ['/srv/new', '/srv/same-size']) {
        const data = await call('sftp_upload', { localPath: local('a', 'fresh'), remotePath: target });
        assert.equal(data.success, true);
        assert.equal(files.get(target).toString(), 'fresh');
        assert.equal(files.has(target + '.tabby-upload'), false);
    }
    const { transferId } = await call('sftp_upload', { localPath: local('a', 'fresh'), remotePath: '/srv/background', sync: false });
    await new Promise(done => setTimeout(done, 1000));
    assert.equal((await call('sftp_get_transfer_status', { transferId })).status, 'running');
    await new Promise(done => setTimeout(done, 700));
    assert.equal((await call('sftp_get_transfer_status', { transferId })).status, 'completed');
}));

test('SFTP: an upload refused in its last step is a failure', () => withSftp({ closeMs: 1400, refuse: 'rename' }, async ({ files, local, call }) => {
    const data = await call('sftp_upload', { localPath: local('a', 'fresh'), remotePath: '/srv/a' });
    assert.equal(data.success, false);
    assert.match(data.error, /Quota exceeded/);
    assert.equal(files.size, 0);
}));

test('SFTP: transfers still end when Tabby never answers', () => withSftp({ silent: true }, async ({ files, local, call }) => {
    assert.equal((await call('sftp_upload', { localPath: local('a', 'fresh'), remotePath: '/srv/a' })).success, true);
    assert.equal(files.get('/srv/a').toString(), 'fresh');
    assert.equal((await call('sftp_download', { localPath: local('b'), remotePath: '/srv/a' })).success, true);
    assert.equal(fs.readFileSync(local('b'), 'utf8'), 'fresh');
}));

test('SFTP: an upload the server never confirms fails instead of waiting forever', () => withSftp({ closeMs: 60000 }, async ({ env, local, call }) => {
    env.sftp.TRANSFER_STALL_MS = 800;
    const data = await call('sftp_upload', { localPath: local('a', 'fresh'), remotePath: '/srv/a' });
    assert.equal(data.success, false);
    assert.match(data.error, /not confirmed/);
}));

test('SFTP: a file that grows while it is downloaded keeps its beginning', () => withSftp({ more: ['-two', '-three'] }, async ({ files, local, call }) => {
    files.set('/srv/log', Buffer.from('one'));
    const data = await call('sftp_download', { localPath: local('log'), remotePath: '/srv/log' });
    assert.deepEqual([data.success, data.bytesTransferred], [true, 13]);
    assert.equal(fs.readFileSync(local('log'), 'utf8'), 'one-two-three');
}));

test('SFTP: cancelling and losing the connection end a transfer', () => withSftp({ closeMs: 3000 }, async ({ env, local, call }) => {
    const { transferId } = await call('sftp_upload', { localPath: local('a', 'fresh'), remotePath: '/srv/a', sync: false });
    assert.equal((await call('sftp_cancel_transfer', { transferId })).success, true);
    assert.equal((await call('sftp_get_transfer_status', { transferId })).status, 'cancelled');
    const running = call('sftp_upload', { localPath: local('a', 'fresh'), remotePath: '/srv/b' });
    await new Promise(done => setTimeout(done, 300));
    env.prod.sshSession.open = false;
    assert.match((await running).error, /connection lost/);
}));

test('context menu: terminal and profile switches, whole split on the tab header', async () => {
    const env = setup();
    const [item] = await env.menu.getItems(env.prod);
    assert.equal(item.label, 'AI (MCP)');
    assert.deepEqual(item.submenu.map(entry => entry.checked), [true, true]);
    item.submenu[0].click();
    assert.equal(env.access.canAccess(env.prod, null), false);
    (await env.menu.getItems(env.prod))[0].submenu[1].click();
    assert.equal(env.access.profileAccess(PROD), 'block');
    (await env.menu.getItems(env.prod))[0].submenu[1].click();
    assert.deepEqual(env.access.rules, [], 'back to the default removes the rule');

    (await env.menu.getItems(env.app.tabs[2]))[0].submenu[0].click();
    assert.deepEqual([env.left, env.right].map(tab => env.access.canAccess(tab, null)), [false, false]);
    assert.deepEqual(await env.menu.getItems(env.app.tabs[3]), [], 'no entry on tabs without a terminal');
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try {
            await fn();
            process.stdout.write(`✓ ${name}\n`);
        } catch (error) {
            failed++;
            process.stdout.write(`✗ ${name}\n  ${error && error.stack || error}\n`);
        }
    }
    if (failed) {
        process.stdout.write(`${failed} of ${tests.length} tab access checks failed.\n`);
        process.exit(1);
    }
    process.stdout.write(`All ${tests.length} tab access checks passed.\n`);
    process.exit(0);
})();
