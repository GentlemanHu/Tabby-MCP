#!/usr/bin/env node
// McpActivityService without Tabby: one command per terminal, other clients wait,
// input lock, and what get_session_list reports (Issue #22).

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'tabby-core') return {};
    if (request === '@angular/core') return { Injectable: () => target => target };
    return originalLoad.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (module, filename) => {
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, experimentalDecorators: true, esModuleInterop: true },
        fileName: filename
    }).outputText;
    module._compile(output, filename);
};

const { McpActivityService } = require(path.join(root, 'src/services/mcpActivity.service.ts'));
const { Subject } = require('rxjs');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const config = { store: { mcp: { activity: { showIndicators: true, lockInput: false, recentSeconds: 30, dockBadge: false } } } };
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const i18n = { t: key => key };
const makeTab = () => {
    const destroyed = new Subject();
    const tab = {
        title: 'test',
        typed: [],
        progress: [],
        destroyed$: destroyed,
        setProgress(value) { this.progress.push(value); },
        sendInput(data) { this.typed.push(data); }
    };
    return { tab, destroy: () => destroyed.next() };
};
const claude = { sessionId: 'a', name: 'Claude Code' };
const codex = { sessionId: 'b', name: 'Codex' };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a second command in the same terminal waits for the first (FIFO)', async () => {
    const activity = new McpActivityService(config, logger, i18n);
    const { tab } = makeTab();
    const first = await activity.acquire(tab, { client: claude, tool: 'exec_command', timeoutMs: 5000 }, 1000);
    assert.equal(first.ok, true);
    const order = [];
    const second = activity.acquire(tab, { client: codex, tool: 'exec_command' }, 2000).then(r => { order.push('codex'); return r; });
    const third = activity.acquire(tab, { client: claude, tool: 'exec_command' }, 2000).then(r => { order.push('claude'); return r; });
    await sleep(50);
    assert.deepEqual(order, [], 'nobody may start while the first command runs');
    assert.equal(activity.describe(tab).busy.client, 'Claude Code');
    first.lease.release();
    const secondResult = await second;
    assert.equal(secondResult.ok, true);
    assert.ok(secondResult.waitedMs >= 40);
    await sleep(20);
    assert.deepEqual(order, ['codex']);
    secondResult.lease.release();
    (await third).lease.release();
    assert.deepEqual(order, ['codex', 'claude']);
    assert.equal(activity.busyCount(), 0);
    assert.equal(activity.describe(tab).lastUsedBy, 'Claude Code');
});

test('waiting gives up with a busy description, or when the client cancels', async () => {
    const activity = new McpActivityService(config, logger, i18n);
    const { tab } = makeTab();
    const held = await activity.acquire(tab, { client: claude, tool: 'exec_command' }, 100);
    const busy = await activity.acquire(tab, { client: codex, tool: 'exec_command' }, 80);
    assert.equal(busy.ok, false);
    assert.equal(busy.busy.client, 'Claude Code');
    assert.equal(busy.busy.tool, 'exec_command');
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    const cancelled = await activity.acquire(tab, { client: codex, tool: 'exec_command' }, 5000, controller.signal);
    assert.equal(cancelled.ok, false);
    assert.equal(cancelled.cancelled, true);
    held.lease.release();
    held.lease.release(); // idempotent
    assert.equal(activity.busyCount(), 0);
});

test('send_input from another client waits; the running client may type', async () => {
    const activity = new McpActivityService(config, logger, i18n);
    const { tab } = makeTab();
    const held = await activity.acquire(tab, { client: claude, tool: 'exec_command' }, 100);
    assert.equal(activity.busyForOthers(tab, claude), undefined);
    assert.equal((await activity.waitForOthers(tab, codex, 50)).client, 'Claude Code');
    setTimeout(() => held.lease.release(), 50);
    assert.equal(await activity.waitForOthers(tab, codex, 2000), undefined);
});

test('input lock drops user typing but not MCP writes, and is removed afterwards', async () => {
    const locked = { store: { mcp: { activity: { lockInput: true, dockBadge: false } } } };
    const activity = new McpActivityService(locked, logger, i18n);
    const { tab } = makeTab();
    const prototypeSend = tab.sendInput;
    const held = await activity.acquire(tab, { client: claude, tool: 'exec_command' }, 100);
    tab.sendInput('user keys');
    activity.send(tab, 'mcp command\n');
    assert.deepEqual(tab.typed, ['mcp command\n']);
    held.lease.release();
    tab.sendInput('after');
    assert.deepEqual(tab.typed, ['mcp command\n', 'after']);
    assert.equal(tab.sendInput, prototypeSend, 'the original sendInput must be restored');
});

test('stop runs the holder callback; progress follows the timeout and is cleared', async () => {
    const activity = new McpActivityService(config, logger, i18n);
    const { tab } = makeTab();
    let stopped = false;
    const held = await activity.acquire(tab, { client: claude, tool: 'exec_command', timeoutMs: 10000 }, 100, undefined, () => { stopped = true; });
    activity['stopHolder'](tab);
    assert.equal(stopped, true);
    assert.ok(tab.progress[0] >= 2 && tab.progress[0] < 100, 'progress is a percentage');
    held.lease.release();
    assert.equal(tab.progress[tab.progress.length - 1], null);
});

test('opened tabs are reported; destroyed tabs are forgotten and wake waiters', async () => {
    const activity = new McpActivityService(config, logger, i18n);
    const { tab, destroy } = makeTab();
    activity.markOpened(tab, codex);
    assert.equal(activity.describe(tab).openedBy, 'Codex');
    const held = await activity.acquire(tab, { client: claude, tool: 'exec_command' }, 100);
    destroy();
    assert.deepEqual(Object.keys(activity.describe(tab)), ['openedBy', 'openedByYou'], 'use of the terminal is forgotten');
    assert.equal(activity.busyCount(), 0);
    held.lease.release();
    const { tab: unused } = makeTab();
    assert.equal(activity.describe(unused), undefined, 'untouched terminals report nothing');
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
        process.stdout.write(`${failed} of ${tests.length} activity checks failed.\n`);
        process.exit(1);
    }
    process.stdout.write(`All ${tests.length} activity checks passed.\n`);
    process.exit(0);
})();
