#!/usr/bin/env node
// Integration test: runs the real McpService (src/services/mcpService.ts) on a loopback port and
// talks to it with the MCP SDK client over Streamable HTTP and legacy SSE.
// Tabby/Angular are stubbed; everything else (express, MCP SDK, Host/Origin/auth checks) is real.

const assert = require('assert/strict');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

// ---------- load TypeScript sources with stubbed Tabby/Angular ----------
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'tabby-core') return {};
    if (request === '@angular/core') return { Injectable: () => target => target };
    return originalLoad.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (module, filename) => {
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2020,
            esModuleInterop: true,
            experimentalDecorators: true,
            resolveJsonModule: true
        },
        fileName: filename
    }).outputText;
    module._compile(output, filename);
};

const { McpService } = require(path.join(root, 'src/services/mcpService.ts'));
const { transformJsonRpcRequestIds, restoreJsonRpcResponseIds } = require(path.join(root, 'src/utils/jsonRpcId.ts'));
const { z } = require('zod');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { SSEClientTransport } = require('@modelcontextprotocol/sdk/client/sse.js');

// ---------- helpers ----------
const freePort = () => new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        server.close(() => resolve(port));
    });
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const silentLogger = process.env.MCP_TEST_DEBUG
    ? { debug: console.log, info: console.log, warn: console.warn, error: console.error }
    : { debug() {}, info() {}, warn() {}, error() {} };

// node:http instead of fetch: fetch silently drops a custom Host header.
function rawPost(port, body, headers = {}) {
    const payload = typeof body === 'string' ? body : JSON.stringify(body);
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port,
            path: '/mcp',
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                accept: 'application/json, text/event-stream',
                'content-length': Buffer.byteLength(payload),
                ...headers
            }
        }, res => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { text += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, sessionId: res.headers['mcp-session-id'], text }));
            res.on('error', reject);
        });
        req.on('error', reject);
        req.end(payload);
    });
}

async function connectStreamable(port, headers, name = 'transport-test') {
    const client = new Client({ name, version: '0.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`),
        headers ? { requestInit: { headers } } : undefined);
    await client.connect(transport);
    return client;
}

// ---------- test fixture ----------
async function main() {
    const port = await freePort();
    const config = {
        store: {
            mcp: {
                port,
                bindAddress: '127.0.0.1',
                allowedHostnames: [],
                authentication: { enabled: false, apiKeys: [] },
                directToolApi: { enabled: false },
                sftp: { enabled: true },
                environmentDetection: { enabled: true }
            }
        },
        save: async () => undefined
    };
    const service = new McpService(config, silentLogger);

    let cancelledByClient = false;
    service.registerToolCategory({
        name: 'test',
        mcpTools: [
            {
                name: 'echo',
                description: 'Echo text back',
                schema: z.object({ text: z.string().describe('Text to echo back') }),
                handler: async ({ text }) => ({ content: [{ type: 'text', text: `echo:${text}` }] })
            },
            {
                name: 'whoami',
                description: 'Report the calling client as seen by tool handlers',
                schema: z.object({}),
                handler: async (_params, extra) => ({
                    content: [{ type: 'text', text: JSON.stringify({ client: extra?.mcpClient?.name, era: extra?.protocolEra || 'legacy' }) }]
                })
            },
            {
                name: 'slow',
                description: 'Wait until cancelled or 5 seconds pass',
                schema: z.object({}),
                handler: async (_params, extra) => {
                    const start = Date.now();
                    while (Date.now() - start < 5000) {
                        if (extra?.signal?.aborted) {
                            cancelledByClient = true;
                            break;
                        }
                        await sleep(20);
                    }
                    return { content: [{ type: 'text', text: 'slow done' }] };
                }
            }
        ]
    });

    await service.startServer(port);
    if (process.env.MCP_TEST_SERVE) {
        process.stdout.write(`serving on ${port}\n`);
        return;
    }
    const tests = [];
    const test = (name, fn) => tests.push([name, fn]);

    test('id rewriting: only unsafe integer ids are touched, and they round-trip', async () => {
        const safe = '{"jsonrpc":"2.0","id":42,"method":"ping","params":{"id":1765800000123456789}}';
        assert.equal(transformJsonRpcRequestIds(safe).changed, false, 'nested non-message ids stay as-is');
        assert.equal(transformJsonRpcRequestIds('not json').changed, false);
        const batch = '[{"jsonrpc":"2.0","id":1765800000123456789,"method":"ping"},{"jsonrpc":"2.0","id":"s","method":"ping"}]';
        const out = transformJsonRpcRequestIds(batch);
        assert.equal(out.changed, true);
        const parsed = JSON.parse(out.text);
        assert.equal(typeof parsed[0].id, 'string');
        assert.equal(parsed[1].id, 's');
        const response = JSON.stringify({ jsonrpc: '2.0', id: parsed[0].id, result: {} });
        assert.equal(restoreJsonRpcResponseIds(response), '{"jsonrpc":"2.0","id":1765800000123456789,"result":{}}');
        const cancel = transformJsonRpcRequestIds(
            '{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":-9223372036854775808}}');
        assert.equal(typeof JSON.parse(cancel.text).params.requestId, 'string', 'cancelled requestId is rewritten too');
        const progress = transformJsonRpcRequestIds(
            '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"x","_meta":{"progressToken":9007199254740993}}}');
        assert.equal(typeof JSON.parse(progress.text).params._meta.progressToken, 'string');
        assert.equal(JSON.parse(progress.text).id, 1);
    });

    test('streamable HTTP: initialize, list and call tools', async () => {
        const client = await connectStreamable(port);
        const { tools } = await client.listTools();
        assert.deepEqual(tools.map(t => t.name).sort(), ['echo', 'slow', 'whoami']);
        const echo = tools.find(t => t.name === 'echo');
        assert.equal(echo.inputSchema.properties.text.description, 'Text to echo back', 'parameter descriptions must survive (zod 4)');
        const result = await client.callTool({ name: 'echo', arguments: { text: 'hi' } });
        assert.equal(result.content[0].text, 'echo:hi');
        await client.close();
    });

    test('several clients at once each get their own server (SDK: one transport per server)', async () => {
        const clients = await Promise.all([1, 2, 3].map(() => connectStreamable(port)));
        const results = await Promise.all(clients.map((c, i) => c.callTool({ name: 'echo', arguments: { text: String(i) } })));
        assert.deepEqual(results.map(r => r.content[0].text), ['echo:0', 'echo:1', 'echo:2']);
        assert.ok(service.getSessions().length >= 3, 'each client must have its own session');
        await Promise.all(clients.map(c => c.close()));
    });

    test('legacy SSE: connect and call a tool', async () => {
        const client = new Client({ name: 'transport-test-sse', version: '0.0.0' });
        await client.connect(new SSEClientTransport(new URL(`http://127.0.0.1:${port}/sse`)));
        const result = await client.callTool({ name: 'echo', arguments: { text: 'sse' } });
        assert.equal(result.content[0].text, 'echo:sse');
        await client.close();
    });

    test('client cancellation reaches the tool handler signal', async () => {
        const client = await connectStreamable(port);
        const controller = new AbortController();
        const call = client.callTool({ name: 'slow', arguments: {} }, undefined, { signal: controller.signal });
        await sleep(200);
        controller.abort();
        await assert.rejects(call);
        const start = Date.now();
        while (!cancelledByClient && Date.now() - start < 3000) await sleep(20);
        assert.equal(cancelledByClient, true, 'notifications/cancelled must abort extra.signal');
        await client.close();
    });

    test('JSON-RPC ids above 2^53 are returned exactly', async () => {
        const bigId = '1765800000123456789';
        const init = await rawPost(port,
            `{"jsonrpc":"2.0","id":${bigId},"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"big","version":"0"}}}`);
        assert.equal(init.status, 200, init.text);
        assert.ok(init.text.includes(`"id":${bigId}`), `response must carry the exact id: ${init.text}`);
        assert.equal(init.text.includes('__tabby_mcp_raw_id_'), false, 'sentinel must not leak');
        const headers = { 'mcp-session-id': init.sessionId, 'mcp-protocol-version': '2025-03-26' };
        await rawPost(port, { jsonrpc: '2.0', method: 'notifications/initialized' }, headers);
        const bigCallId = '9223372036854775807';
        const call = await rawPost(port,
            `{"jsonrpc":"2.0","id":${bigCallId},"method":"tools/call","params":{"name":"echo","arguments":{"text":"big"}}}`, headers);
        assert.ok(call.text.includes(`"id":${bigCallId}`), call.text);
        assert.ok(call.text.includes('echo:big'), call.text);

        // Cancelling a request that was sent with a big id must reach the handler.
        cancelledByClient = false;
        const slowId = '1765800000999999999';
        const slow = rawPost(port, `{"jsonrpc":"2.0","id":${slowId},"method":"tools/call","params":{"name":"slow","arguments":{}}}`, headers);
        await sleep(200);
        const cancel = await rawPost(port,
            `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":${slowId},"reason":"test"}}`, headers);
        assert.equal(cancel.status, 202, cancel.text);
        const start = Date.now();
        while (!cancelledByClient && Date.now() - start < 3000) await sleep(20);
        assert.equal(cancelledByClient, true, 'cancellation by big id must abort extra.signal');
        await Promise.race([slow, sleep(1000)]).catch(() => undefined);
    });

    test('Host header: DNS names rejected unless listed in allowedHostnames', async () => {
        const body = { jsonrpc: '2.0', id: 1, method: 'ping' };
        const rejected = await rawPost(port, body, { host: `tabby.example:${port}` });
        assert.equal(rejected.status, 403);
        config.store.mcp.allowedHostnames = [' Tabby.Example '];
        const accepted = await rawPost(port, body, { host: `tabby.example:${port}` });
        assert.notEqual(accepted.status, 403, 'a listed hostname must pass the Host check');
        const origin = await rawPost(port, body, { host: `tabby.example:${port}`, origin: `http://evil.example:${port}` });
        assert.equal(origin.status, 403, 'unlisted Origin must still be rejected');
        config.store.mcp.allowedHostnames = [];
    });

    test('clients are named from initialize clientInfo', async () => {
        const client = await connectStreamable(port);
        const session = service.getSessions().find(item => item.clientName === 'transport-test');
        assert.ok(session, 'the session must carry the client name');
        assert.equal(service.describeClient(session.id).name, 'transport-test');
        await client.close();
    });

    test('clients of the same name are numbered; a client is gone once its event stream closes', async () => {
        const first = await connectStreamable(port, undefined, 'twin');
        const second = await connectStreamable(port, undefined, 'twin');
        const ids = [first, second].map(client => client.transport.sessionId);
        await sleep(200); // the SDK client opens its event stream after initialize
        assert.deepEqual(ids.map(id => service.describeClient(id).label), ['twin', 'twin #2']);
        assert.deepEqual(ids.map(id => service.isClientConnected(id)), [true, true]);
        await first.close(); // sends no DELETE
        await sleep(200);
        assert.deepEqual(ids.map(id => service.isClientConnected(id)), [false, true]);
        assert.equal(service.describeClient(ids[1]).label, 'twin #2', 'numbers do not change while connected');
        const third = await connectStreamable(port, undefined, 'twin');
        assert.equal(service.describeClient(third.transport.sessionId).label, 'twin', 'free numbers are used again');
        assert.equal(service.isClientConnected('session-from-before-the-restart'), true, 'may still come back');
        service.rememberClient({ sessionId: 'window-before-restart', name: 'twin', label: 'twin #5' });
        assert.equal(service.describeClient('window-before-restart').label, 'twin #5', 'windows keep name and number after a restart');
        service['startedAt'] -= 11 * 60 * 1000;
        assert.equal(service.isClientConnected('session-from-before-the-restart'), false);
        await second.close();
        await third.close();
    });

    test('sessions left without DELETE are released, and a returning client resumes', async () => {
        const sessions = [];
        for (let i = 0; i < 5; i++) {
            const init = await rawPost(port,
                { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'leaky', version: '1' } } });
            assert.equal(init.status, 200, init.text);
            sessions.push(init.sessionId);
        }
        const open = () => service.getSessions().filter(item => sessions.includes(item.id)).length;
        assert.equal(open(), 5);
        config.store.mcp.sessionIdleMinutes = 0.0005; // 30 ms
        await sleep(80);
        service['reapIdleSessions']();
        config.store.mcp.sessionIdleMinutes = 10;
        assert.equal(open(), 0, 'idle sessions must be closed');

        const headers = { 'mcp-session-id': sessions[0], 'mcp-protocol-version': '2025-03-26' };
        const call = await rawPost(port, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'echo', arguments: { text: 'back' } } }, headers);
        assert.equal(call.status, 200, call.text);
        assert.ok(call.text.includes('echo:back'), call.text);
        const resumed = service.getSessions().find(item => item.id === sessions[0]);
        assert.equal(resumed.revived, true);
        assert.equal(resumed.clientName, 'leaky', 'a resumed session keeps the client name');
        await service.closeSession(sessions[0]);
    });

    test('a session with an open event stream is never reaped', async () => {
        const client = await connectStreamable(port);
        await sleep(100); // let the client open its GET stream
        const id = client.transport?.sessionId || client._transport?.sessionId;
        assert.ok(id, 'client must have a session id');
        config.store.mcp.sessionIdleMinutes = 0.0005;
        await sleep(80);
        service['reapIdleSessions']();
        config.store.mcp.sessionIdleMinutes = 10;
        assert.ok(service.getSessions().some(item => item.id === id), 'a connected client must keep its session');
        await client.close();
    });

    test('an SDK client keeps working after the server restarts (Tabby restart)', async () => {
        const client = await connectStreamable(port);
        await client.callTool({ name: 'echo', arguments: { text: 'one' } });
        await service.stopServer();
        await service.startServer(port);
        await sleep(300); // let the client's connection pool notice the closed sockets
        const result = await client.callTool({ name: 'echo', arguments: { text: 'two' } });
        assert.equal(result.content[0].text, 'echo:two');
        await client.close();
    });

    test('unknown session ids that are not usable are still rejected', async () => {
        const bad = await rawPost(port, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'mcp-session-id': 'short', 'mcp-protocol-version': '2025-03-26' });
        assert.equal(bad.status, 404, bad.text);
    });

    test('STDIO bridge works, also with an API key', async () => {
        const { spawn } = require('child_process');
        const runBridge = async (extraArgs, env) => {
            const child = spawn(process.execPath, [path.join(root, 'scripts/stdio-bridge.js'), '--port', String(port), ...extraArgs],
                { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
            const lines = [];
            let buffer = '';
            child.stdout.on('data', chunk => {
                buffer += chunk;
                let index;
                while ((index = buffer.indexOf('\n')) >= 0) {
                    lines.push(buffer.slice(0, index));
                    buffer = buffer.slice(index + 1);
                }
            });
            const request = async (message) => {
                const before = lines.length;
                child.stdin.write(JSON.stringify(message) + '\n');
                const start = Date.now();
                while (lines.length === before && Date.now() - start < 8000) await sleep(20);
                return lines[before] ? JSON.parse(lines[before]) : undefined;
            };
            try {
                const init = await request({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'bridge-test', version: '0' } } });
                assert.ok(init && init.result, `initialize via bridge: ${JSON.stringify(init)}`);
                child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
                const call = await request({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: { text: 'bridge' } } });
                assert.equal(call?.result?.content?.[0]?.text, 'echo:bridge');
            } finally {
                child.kill();
            }
        };
        await runBridge([], {});
        const secret = await service.createApiKey('bridge');
        config.store.mcp.authentication.enabled = true;
        try {
            await runBridge([], { TABBY_MCP_API_KEY: secret });
            await runBridge(['--api-key', secret], { TABBY_MCP_API_KEY: '' });
        } finally {
            config.store.mcp.authentication.enabled = false;
        }
    });

    test('MCP 2026-07-28 clients are served statelessly by SDK v2 (dual-era endpoint)', async () => {
        const { Client: ModernClient, StreamableHTTPClientTransport: ModernTransport } = require('@modelcontextprotocol/client');
        for (const mode of [{ pin: '2026-07-28' }, 'auto']) {
            const client = new ModernClient({ name: 'modern-test', version: '2.0.0' }, { versionNegotiation: { mode } });
            await client.connect(new ModernTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
            assert.equal(client.getProtocolEra(), 'modern', `mode ${JSON.stringify(mode)} must negotiate the modern era`);
            assert.equal(client.getNegotiatedProtocolVersion(), '2026-07-28');
            const { tools } = await client.listTools();
            assert.deepEqual(tools.map(t => t.name).sort(), ['echo', 'slow', 'whoami']);
            assert.equal(tools.find(t => t.name === 'echo').inputSchema.properties.text.description, 'Text to echo back');
            const echo = await client.callTool({ name: 'echo', arguments: { text: 'modern' } });
            assert.equal(echo.content[0].text, 'echo:modern');
            const who = JSON.parse((await client.callTool({ name: 'whoami', arguments: {} })).content[0].text);
            assert.deepEqual(who, { client: 'modern-test', era: 'modern' });
            await client.close();
        }
        assert.ok(service.getSessions().some(item => item.id === 'modern:modern-test' && item.type === 'modern'),
            '2026-07-28 clients appear in the connection monitor');
    });

    test('SDK v2 clients pinned to the 2025 era still get sessions', async () => {
        const { Client: ModernClient, StreamableHTTPClientTransport: ModernTransport } = require('@modelcontextprotocol/client');
        const client = new ModernClient({ name: 'legacy-v2', version: '2.0.0' }, { versionNegotiation: { mode: 'legacy' } });
        await client.connect(new ModernTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
        assert.equal(client.getProtocolEra(), 'legacy');
        const who = JSON.parse((await client.callTool({ name: 'whoami', arguments: {} })).content[0].text);
        assert.deepEqual(who, { client: 'legacy-v2', era: 'legacy' });
        await client.close();
    });

    test('cancelling a 2026-07-28 call reaches the tool handler signal', async () => {
        const { Client: ModernClient, StreamableHTTPClientTransport: ModernTransport } = require('@modelcontextprotocol/client');
        const client = new ModernClient({ name: 'modern-cancel', version: '2.0.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
        await client.connect(new ModernTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
        cancelledByClient = false;
        const controller = new AbortController();
        const call = client.callTool({ name: 'slow', arguments: {} }, { signal: controller.signal });
        await sleep(200);
        controller.abort();
        await assert.rejects(call);
        const start = Date.now();
        while (!cancelledByClient && Date.now() - start < 3000) await sleep(20);
        assert.equal(cancelledByClient, true, 'aborting a modern request must abort the handler signal');
        await client.close();
    });

    test('2026-07-28 raw requests: exact big ids, discover, API key and Host checks', async () => {
        const envelope = {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': { name: 'raw-modern', version: '1' },
            'io.modelcontextprotocol/clientCapabilities': {}
        };
        const headers = { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'server/discover' };
        const bigId = '1765800000123456789';
        const call = await rawPost(port,
            `{"jsonrpc":"2.0","id":${bigId},"method":"tools/call","params":{"name":"echo","arguments":{"text":"raw"},"_meta":${JSON.stringify(envelope)}}}`,
            { ...headers, 'mcp-method': 'tools/call', 'mcp-name': 'echo' });
        assert.equal(call.status, 200, call.text);
        assert.ok(call.text.includes(`"id":${bigId}`), call.text);
        assert.ok(call.text.includes('echo:raw'), call.text);
        assert.equal(call.text.includes('__tabby_mcp_raw_id_'), false);
        const discover = await rawPost(port, { jsonrpc: '2.0', id: 2, method: 'server/discover', params: { _meta: envelope } }, headers);
        assert.equal(discover.status, 200, discover.text);
        assert.ok(discover.text.includes('2026-07-28'), discover.text);

        const evil = await rawPost(port, { jsonrpc: '2.0', id: 3, method: 'server/discover', params: { _meta: envelope } },
            { ...headers, host: `evil.example:${port}` });
        assert.equal(evil.status, 403, 'Host checks apply to 2026-07-28 requests');
        const secret = await service.createApiKey('modern');
        config.store.mcp.authentication.enabled = true;
        try {
            const denied = await rawPost(port, { jsonrpc: '2.0', id: 4, method: 'server/discover', params: { _meta: envelope } }, headers);
            assert.equal(denied.status, 401, 'API keys apply to 2026-07-28 requests');
            const allowed = await rawPost(port, { jsonrpc: '2.0', id: 5, method: 'server/discover', params: { _meta: envelope } },
                { ...headers, authorization: `Bearer ${secret}` });
            assert.equal(allowed.status, 200, allowed.text);
        } finally {
            config.store.mcp.authentication.enabled = false;
        }
    });

    test('API key authentication', async () => {
        const secret = await service.createApiKey('test');
        config.store.mcp.authentication.enabled = true;
        const denied = await rawPost(port, { jsonrpc: '2.0', id: 1, method: 'ping' });
        assert.equal(denied.status, 401);
        const client = await connectStreamable(port, { Authorization: `Bearer ${secret}` });
        const result = await client.callTool({ name: 'echo', arguments: { text: 'auth' } });
        assert.equal(result.content[0].text, 'echo:auth');
        await client.close();
        config.store.mcp.authentication.enabled = false;
    });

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
    await service.stopServer();
    if (failed) {
        process.stdout.write(`${failed} of ${tests.length} transport checks failed.\n`);
        process.exit(1);
    }
    process.stdout.write(`All ${tests.length} transport checks passed.\n`);
    process.exit(0);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
