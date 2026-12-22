import { Injectable } from '@angular/core';
import { ConfigService } from 'tabby-core';
import express, { Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { IncomingMessage, ServerResponse } from 'http';
import * as http from 'http';
import * as os from 'os';
import { Socket } from 'net';
import { McpLoggerService } from './mcpLogger.service';
import { McpApiKey, ToolCategory, McpTool } from '../types/types';
import { randomUUID } from 'crypto';
import { PLUGIN_VERSION } from '../version';
import { generateMcpApiKey, matchesMcpApiKey } from './mcpAuthentication.service';
import { restoreJsonRpcResponseIds, transformJsonRpcRequestIds } from '../utils/jsonRpcId';
import { ModernMcpEndpoint } from './modernEndpoint';
import {
    ClientInfo, SessionLifecycle, clientInfoFromInitialize, clientNameFromUserAgent, isRevivableSessionId,
    reviveStreamableTransport
} from './sessionLifecycle';
import { clientKind, clientNumberOf } from '../utils/clientIdentity';

/** Who is calling a tool; passed to handlers as `extra.mcpClient`. */
export interface McpClientRef {
    sessionId: string;
    name: string;
    /** Name with a number when several clients of that name are connected */
    label?: string;
}

const REAPER_INTERVAL_MS = 60 * 1000;
/** After a start, clients of earlier sessions get this long to come back before they count as gone. */
const RETURN_GRACE_MS = 10 * 60 * 1000;
const DEFAULT_SESSION_IDLE_MINUTES = 10;

/**
 * MCP Server Service - Core MCP server with Streamable HTTP and SSE transport
 *
 * Supports both:
 * - Streamable HTTP (new, recommended): Single /mcp endpoint
 * - Legacy SSE: GET /sse + POST /messages (backwards compatible)
 */
@Injectable({ providedIn: 'root' })
export class McpService {
    // Per-session McpServer instances. The SDK connects one transport per Protocol instance
    // (1.32 throws on a second connect), and one client's disconnect never touches another's requests.
    private sessionServers: { [sessionId: string]: McpServer } = {};
    private legacyTransports: { [sessionId: string]: SSEServerTransport } = {};
    private streamableTransports: { [sessionId: string]: StreamableHTTPServerTransport } = {};
    private app!: express.Application;
    private httpServer?: http.Server;
    /** Address the running server is actually bound to (may differ from config until restart) */
    private activeBindAddress?: string;
    private sockets = new Set<Socket>();
    private isRunning = false;
    private lifecycle = new SessionLifecycle();
    private reaperTimer?: ReturnType<typeof setInterval>;
    private startedAt = Date.now();
    /** Tells apart several connected clients of the same name ("claude-code", "claude-code #2") */
    private clientNumbers = new Map<string, { kind: string; number: number }>();
    private startPromise?: Promise<void>;
    private lifecycleGeneration = 0;
    private toolCategories: ToolCategory[] = [];
    // Store tool definitions for registering with each new server
    private registeredTools: { name: string, description: string, schema: any, objectSchema: any, handler: any }[] = [];
    /** MCP 2026-07-28 (stateless) serving next to the 2025-era sessions; created on first use. */
    private modern?: ModernMcpEndpoint;
    // Track whether tool endpoints have been registered to prevent duplicates on restart
    private toolEndpointsConfigured = false;
    private readonly instanceId = randomUUID();
    private controlToken?: string;

    private isToolEnabled(toolName: string): boolean {
        if (toolName === 'get_session_environment') {
            return this.config?.store?.mcp?.environmentDetection?.enabled === true;
        }
        if (toolName.startsWith('sftp_')) {
            return this.config?.store?.mcp?.sftp?.enabled !== false;
        }
        return true;
    }

    private getEnabledToolsFromCategory(category: ToolCategory): McpTool[] {
        return category.mcpTools.filter(tool => this.isToolEnabled(tool.name));
    }

    constructor(
        public config: ConfigService,
        private logger: McpLoggerService
    ) {
        this.initializeServer();
    }

    /**
     * Initialize the MCP service (no longer creates a single server)
     */
    private initializeServer(): void {
        // Configure Express - servers are created per-session now
        this.configureExpress();
        this.logger.info('MCP Service initialized (Streamable HTTP + Legacy SSE) - per-session servers');
    }

    /**
     * Create a new McpServer instance for a specific session
     * Each client gets its own server to avoid SDK Bug #1459
     */
    private createServerForSession(sessionId: string): McpServer {
        const server = new McpServer({
            name: 'Tabby MCP',
            version: PLUGIN_VERSION
        });

        // Register enabled tools with this server instance
        const enabledTools = this.registeredTools.filter(tool => this.isToolEnabled(tool.name));
        for (const toolDef of enabledTools) {
            // The last callback argument is the SDK's RequestHandlerExtra; add the caller to it.
            const handler = (...args: any[]) => {
                const extra = args[args.length - 1];
                if (extra && typeof extra === 'object') {
                    extra.mcpClient = this.describeClient(sessionId);
                }
                return toolDef.handler(...args);
            };
            (server.tool as any)(
                toolDef.name,
                toolDef.description,
                toolDef.schema,
                handler
            );
        }

        this.sessionServers[sessionId] = server;
        this.logger.debug(`[Session ${sessionId}] Created new McpServer with ${enabledTools.length} tools`);
        return server;
    }

    /**
     * Clean up server for a specific session
     */
    private cleanupServerForSession(sessionId: string): void {
        if (this.sessionServers[sessionId]) {
            delete this.sessionServers[sessionId];
            this.logger.debug(`[Session ${sessionId}] Cleaned up McpServer`);
        }
    }

    /**
     * Register a tool category - stores definitions for per-session server creation
     */
    public registerToolCategory(category: ToolCategory): void {
        this.toolCategories.push(category);

        category.mcpTools.forEach(tool => {
            // Extract the raw shape from z.object() for MCP SDK compatibility
            // MCP SDK expects { key: z.string() } format, not z.object({...})
            const rawShape = tool.schema && typeof tool.schema === 'object' && 'shape' in tool.schema
                ? (tool.schema as any).shape
                : tool.schema;

            this.logger.debug(`Registering tool: ${tool.name} with schema keys: ${Object.keys(rawShape || {}).join(', ')}`);

            // Store tool definition for later registration with per-session servers
            this.registeredTools.push({
                name: tool.name,
                description: tool.description,
                schema: rawShape,
                objectSchema: tool.schema,
                handler: tool.handler
            });

            this.logger.info(`Registered tool definition: ${tool.name}`);
        });
    }

    /**
     * Register a single tool - stores definition for per-session server creation
     */
    public registerTool(tool: McpTool): void {
        // Extract the raw shape from z.object() for MCP SDK compatibility
        const rawShape = tool.schema && typeof tool.schema === 'object' && 'shape' in tool.schema
            ? (tool.schema as any).shape
            : tool.schema;

        // Store tool definition for later registration with per-session servers
        this.registeredTools.push({
            name: tool.name,
            description: tool.description,
            schema: rawShape,
            objectSchema: tool.schema,
            handler: tool.handler
        });

        this.logger.info(`Registered tool definition: ${tool.name}`);
    }

    private getModernEndpoint(): ModernMcpEndpoint {
        if (!this.modern) {
            this.modern = new ModernMcpEndpoint({
                name: 'Tabby MCP',
                version: PLUGIN_VERSION,
                tools: () => this.registeredTools
                    .filter(tool => this.isToolEnabled(tool.name))
                    .map(tool => ({ name: tool.name, description: tool.description, schema: tool.objectSchema, handler: tool.handler })),
                logger: this.logger
            });
        }
        return this.modern;
    }

    /** 2026-07-28 clients have no session; list them in the monitor by client name. */
    private noteModernRequest(req: Request): void {
        const messages = Array.isArray(req.body) ? req.body : [req.body];
        const info = messages.map((message: any) => message?.params?._meta?.['io.modelcontextprotocol/clientInfo']).find(Boolean);
        const name = (typeof info?.name === 'string' && info.name.trim())
            ? String(info.name).trim().slice(0, 60)
            : clientNameFromUserAgent(req.headers['user-agent']) || 'MCP client';
        const id = `modern:${name}`;
        if (!this.sessionMetadata.has(id)) {
            this.initSessionMetadata(id, 'modern', req);
            this.setClientInfo(id, { name, version: typeof info?.version === 'string' ? info.version.slice(0, 30) : undefined });
        }
        const first = messages.find((message: any) => message?.method);
        if (first) {
            this.trackActivity(id, first.method === 'tools/call' && first.params?.name ? `tools/call: ${first.params.name}` : first.method);
        }
    }

    /**
     * Create a Streamable HTTP session. With `revive`, the transport is marked as already
     * initialized under the client's existing session id (its session was closed while the
     * client was away). Returns undefined if the session could not be created.
     */
    private async openStreamableSession(
        sessionId: string,
        req: Request,
        revive: boolean
    ): Promise<StreamableHTTPServerTransport | undefined> {
        if (revive && !isRevivableSessionId(sessionId)) {
            return undefined;
        }
        const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => sessionId,
            onsessioninitialized: (sid) => {
                this.logger.info(`Streamable HTTP: Session initialized: ${sid}`);
            }
        });
        transport.onclose = () => {
            this.logger.info(`Streamable HTTP: Transport closed (onclose): ${sessionId}`);
            const current = this.streamableTransports[sessionId];
            if (current && current !== transport) {
                return; // A returning client already resumed this session on a new transport.
            }
            delete this.streamableTransports[sessionId];
            this.retireSession(sessionId);
        };

        this.streamableTransports[sessionId] = transport;
        this.initSessionMetadata(sessionId, 'streamable', req);
        const server = this.createServerForSession(sessionId);
        try {
            await server.connect(transport);
            if (revive && !reviveStreamableTransport(transport, sessionId)) {
                throw new Error('This MCP SDK version cannot resume sessions');
            }
        } catch (error: any) {
            delete this.streamableTransports[sessionId];
            this.sessionMetadata.delete(sessionId);
            this.cleanupServerForSession(sessionId);
            this.logger.warn(`Streamable HTTP: Could not ${revive ? 'resume' : 'create'} session ${sessionId}:`, error?.message || error);
            return undefined;
        }

        if (revive) {
            const meta = this.sessionMetadata.get(sessionId);
            if (meta) {
                meta.revived = true;
                const known = this.lifecycle.retiredClient(sessionId);
                if (known) {
                    meta.clientName = known.name;
                    meta.clientVersion = known.version;
                }
            }
            this.logger.info(`Streamable HTTP: Resumed session ${sessionId} for a returning client`);
        } else {
            this.logger.info(`Streamable HTTP: New session created: ${sessionId}`);
        }
        return transport;
    }

    /** Forget a closed session, keeping its client name in case the client comes back. */
    private retireSession(sessionId: string): void {
        const meta = this.sessionMetadata.get(sessionId);
        this.lifecycle.forget(sessionId, meta?.clientName ? { name: meta.clientName, version: meta.clientVersion } : undefined);
        this.sessionMetadata.delete(sessionId);
        this.cleanupServerForSession(sessionId);
    }

    /** Close Streamable HTTP sessions whose client has gone away (no open stream, no requests). */
    private reapIdleSessions(): void {
        const minutes = Number(this.config.store.mcp?.sessionIdleMinutes ?? DEFAULT_SESSION_IDLE_MINUTES);
        const idleMs = (minutes > 0 ? minutes : DEFAULT_SESSION_IDLE_MINUTES) * 60 * 1000;
        for (const meta of Array.from(this.sessionMetadata.values())) {
            if (meta.type === 'modern' && Date.now() - meta.lastActive >= idleMs) {
                this.sessionMetadata.delete(meta.id); // stateless clients: only the monitor entry
            }
        }
        const idle = this.lifecycle.idleSessions(Object.keys(this.streamableTransports), minutes * 60 * 1000);
        for (const sessionId of idle) {
            const transport = this.streamableTransports[sessionId];
            this.logger.info(`Streamable HTTP: Closing idle session ${sessionId} (no activity for ${minutes} min)`);
            void transport?.close().catch(() => undefined);
            // onclose normally does this; make sure the entry goes away even if close() throws.
            delete this.streamableTransports[sessionId];
            this.retireSession(sessionId);
        }
    }

    private startReaper(): void {
        this.stopReaper();
        this.startedAt = Date.now();
        this.reaperTimer = setInterval(() => this.reapIdleSessions(), REAPER_INTERVAL_MS);
        (this.reaperTimer as any)?.unref?.();
    }

    private stopReaper(): void {
        if (this.reaperTimer) {
            clearInterval(this.reaperTimer);
            this.reaperTimer = undefined;
        }
    }

    private setClientInfo(sessionId: string, info: ClientInfo | undefined): void {
        const meta = this.sessionMetadata.get(sessionId);
        if (meta && info) {
            meta.clientName = info.name;
            meta.clientVersion = info.version;
        }
    }

    /** Display name of the MCP client behind a session (clientInfo, else User-Agent). */
    public describeClient(sessionId: string): McpClientRef {
        const meta = this.sessionMetadata.get(sessionId);
        const name = meta?.clientName
            || this.lifecycle.retiredClient(sessionId)?.name
            || clientNameFromUserAgent(meta?.userAgent)
            || 'MCP client';
        const number = this.clientNumber(sessionId, clientKind(name));
        return { sessionId, name, label: number > 1 ? `${name} #${number}` : name };
    }

    /** Remember name and number a client had before a restart (from the terminals it opened). */
    public rememberClient(client: { sessionId: string; name: string; label?: string }): void {
        if (client.sessionId && !this.clientNumbers.has(client.sessionId)) {
            this.clientNumbers.set(client.sessionId, { kind: clientKind(client.name), number: clientNumberOf(client) });
            this.lifecycle.remember(client.sessionId, { name: client.name });
        }
    }

    /** Stable while the client is connected; numbers of clients that left are used again. */
    private clientNumber(sessionId: string, kind: string): number {
        const taken = new Set<number>();
        for (const [id, entry] of this.clientNumbers) {
            if (id !== sessionId && !this.isClientConnected(id)) {
                if (this.clientNumbers.size > 500) {
                    this.clientNumbers.delete(id);
                }
            } else if (id !== sessionId && entry.kind === kind) {
                taken.add(entry.number);
            }
        }
        const own = this.clientNumbers.get(sessionId);
        if (own?.kind === kind && !taken.has(own.number)) {
            return own.number;
        }
        let number = 1;
        while (taken.has(number)) {
            number++;
        }
        this.clientNumbers.set(sessionId, { kind, number });
        return number;
    }

    /**
     * Whether the client of a session is still there. Shortly after a start, sessions from before
     * count as connected: their clients come back with the next request.
     */
    public isClientConnected(sessionId: string): boolean {
        if (this.legacyTransports[sessionId]) {
            return true;
        }
        if (this.streamableTransports[sessionId]) {
            return this.lifecycle.isPresent(sessionId);
        }
        return isRevivableSessionId(sessionId) && !sessionId.startsWith('modern:')
            && !this.lifecycle.hasSeen(sessionId) && Date.now() - this.startedAt < RETURN_GRACE_MS;
    }

    /**
     * Configure Express server with Streamable HTTP and SSE endpoints
     */
    private configureExpress(): void {
        this.app = express();

        // Parse JSON for all routes
        this.app.use(express.json({
            verify: (req: any, _res, buf) => {
                if (buf && buf.length) {
                    req.rawBodyText = buf.toString('utf8');
                }
            }
        }));
        this.app.use((req, res, next) => {
            this.installJsonRpcIdResponseRewriter(res);
            next();
        });
        this.app.use((req, res, next) => {
            const rawBody = (req as any).rawBodyText;
            if (typeof rawBody === 'string' && rawBody.length) {
                const transformed = transformJsonRpcRequestIds(rawBody);
                if (transformed.changed) {
                    try {
                        req.body = JSON.parse(transformed.text);
                        // The restored ids are shorter than the sentinels, so any
                        // Content-Length computed upstream would be wrong.
                        (res as any).__tabbyMcpIdsRewritten = true;
                    } catch {
                        // Keep the body parsed by express.json if rewriting failed.
                    }
                }
            }
            next();
        });
        this.app.use((req, res, next) => {
            if (this.checkHost(req, res)) {
                next();
            }
        });

        this.app.use((req, res, next) => {
            if (req.path === '/health' || req.path === '/internal/shutdown') {
                next();
                return;
            }
            if (this.authenticateRequest(req, res)) {
                next();
            }
        });

        // Health check endpoint
        this.app.get('/health', (_, res) => {
            res.status(200).json({
                status: 'ok',
                server: 'Tabby MCP',
                version: PLUGIN_VERSION,
                instanceId: this.instanceId,
                transport: 'StreamableHTTP + SSE',
                uptime: process.uptime()
            });
        });

        // Internal loopback-only handover endpoint. A newly launched Tabby window
        // uses the persisted token to ask a stale previous plugin instance to
        // release the configured port (Issue #5). This is intentionally not
        // documented as a public API.
        this.app.post('/internal/shutdown', (req: Request, res: Response) => {
            const suppliedToken = req.headers['x-tabby-mcp-control-token'];
            if (!this.isControlPlaneRequest(req) || !this.controlToken || suppliedToken !== this.controlToken) {
                res.status(403).json({ error: 'Forbidden' });
                return;
            }

            res.status(202).json({ message: 'Shutdown accepted', instanceId: this.instanceId });
            setTimeout(() => {
                void this.stopServerInternal(true, 'stale instance handover').catch(error => {
                    this.logger.error('Stale instance handover shutdown failed:', error);
                });
            }, 50);
        });

        // Server info endpoint
        this.app.get('/info', (_, res) => {
            res.status(200).json({
                name: 'Tabby MCP',
                version: PLUGIN_VERSION,
                protocolVersion: '2025-03-26',
                transports: ['streamable-http', 'sse'],
                endpoints: {
                    streamableHttp: '/mcp',
                    legacySse: '/sse',
                    legacyMessages: '/messages'
                },
                tools: this.toolCategories.flatMap(c => this.getEnabledToolsFromCategory(c).map(t => ({
                    name: t.name,
                    description: t.description
                })))
            });
        });

        // Tools list endpoint (for debugging)
        this.app.get('/tools', (_, res) => {
            res.status(200).json({
                count: this.toolCategories.reduce((sum, c) => sum + this.getEnabledToolsFromCategory(c).length, 0),
                categories: this.toolCategories.map(c => ({
                    name: c.name,
                    tools: this.getEnabledToolsFromCategory(c).map(t => t.name)
                }))
            });
        });

        // ============================================================
        // STREAMABLE HTTP TRANSPORT (New, Recommended - Protocol 2025-03-26)
        // Single endpoint handling all MCP communication
        // ============================================================

        this.app.all('/mcp', async (req: Request, res: Response) => {
            // Validate Origin header for security (DNS rebinding protection)
            if (!this.checkOrigin(req, res)) {
                return;
            }

            // MCP 2026-07-28 clients (per-request metadata, no initialize) are served statelessly
            // by the SDK v2 handler; 2025-era traffic continues below unchanged.
            const modern = this.getModernEndpoint();
            if (await modern.accepts(req, req.body)) {
                this.noteModernRequest(req);
                try {
                    await modern.handle(req, res, req.body);
                } catch (error: any) {
                    this.logger.error('MCP 2026-07-28 request failed:', error);
                    if (!res.headersSent) {
                        res.status(500).json({
                            jsonrpc: '2.0',
                            error: { code: -32603, message: error?.message || 'Internal error' },
                            id: req.body?.id ?? null
                        });
                    }
                }
                return;
            }

            // GET and DELETE must be handled by the SDK so Accept, protocol version,
            // session validation, single-stream enforcement, and SSE routing all apply.
            if (req.method === 'GET' || req.method === 'DELETE') {
                const sessionId = req.headers['mcp-session-id'] as string | undefined;
                let transport = sessionId ? this.streamableTransports[sessionId] : undefined;
                if (!transport && sessionId && req.method === 'GET') {
                    // The client reopens its event stream after its session was closed: revive it.
                    transport = await this.openStreamableSession(sessionId, req, true);
                }
                if (!transport) {
                    res.status(sessionId ? 404 : 400).json({
                        jsonrpc: '2.0',
                        error: {
                            code: sessionId ? -32001 : -32000,
                            message: sessionId ? 'Session not found' : 'Mcp-Session-Id header is required'
                        },
                        id: null
                    });
                    return;
                }

                this.lifecycle.trackResponse(sessionId!, res, req.method === 'GET');
                try {
                    await transport.handleRequest(req, res);
                } catch (error: any) {
                    this.logger.error(`Streamable HTTP: ${req.method} request failed:`, error);
                    if (!res.headersSent) {
                        res.status(500).json({
                            jsonrpc: '2.0',
                            error: { code: -32603, message: error.message || 'Internal error' },
                            id: null
                        });
                    }
                }
                return;
            }

            // Handle POST request - main message handling
            if (req.method === 'POST') {
                const clientSessionId = req.headers['mcp-session-id'] as string | undefined;
                const initializeRequest = this.isInitializeRequest(req.body);
                let transport = clientSessionId ? this.streamableTransports[clientSessionId] : undefined;
                let createdTransport = false;

                if (!transport && !clientSessionId && !initializeRequest) {
                    res.status(400).json({
                        jsonrpc: '2.0',
                        error: { code: -32000, message: 'Initialize the session before sending MCP messages' },
                        id: req.body?.id ?? null
                    });
                    return;
                }

                const sessionId = clientSessionId || randomUUID();
                this.logger.debug(`Streamable HTTP: POST /mcp sessionId=${sessionId}`);

                if (!transport) {
                    // New session, or a known client whose session was closed (idle timeout, Tabby restart):
                    // revive it under the same id instead of failing with 404.
                    transport = await this.openStreamableSession(sessionId, req, !initializeRequest);
                    if (!transport) {
                        res.status(clientSessionId ? 404 : 500).json({
                            jsonrpc: '2.0',
                            error: clientSessionId
                                ? { code: -32001, message: `Session not found: ${clientSessionId}` }
                                : { code: -32603, message: 'Failed to create session' },
                            id: req.body?.id ?? null
                        });
                        return;
                    }
                    createdTransport = true;
                }

                if (initializeRequest) {
                    this.setClientInfo(sessionId, clientInfoFromInitialize(req.body));
                }

                // Track activity
                if (req.body?.method) {
                    let activity = req.body.method;
                    if (activity === 'tools/call' && req.body.params?.name) {
                        activity += `: ${req.body.params.name}`;
                    }
                    this.trackActivity(sessionId, activity);
                }

                // Handle the message
                this.lifecycle.trackResponse(sessionId, res);
                try {
                    await transport.handleRequest(req, res, req.body);
                    if (createdTransport && !transport.sessionId) {
                        await transport.close();
                    }
                } catch (error: any) {
                    if (createdTransport) {
                        await transport.close().catch(() => undefined);
                    }
                    this.logger.error('Streamable HTTP: Error handling request:', error);
                    if (!res.headersSent) {
                        res.status(500).json({
                            jsonrpc: '2.0',
                            error: { code: -32603, message: error.message || 'Internal error' },
                            id: req.body?.id ?? null
                        });
                    }
                }
                return;
            }

            // Method not allowed
            res.setHeader('Allow', 'GET, POST, DELETE');
            res.status(405).json({ error: 'Method not allowed' });
        });

        // ============================================================
        // LEGACY SSE TRANSPORT (Backwards Compatible - Protocol 2024-11-05)
        // GET /sse for SSE stream, POST /messages for sending
        // ============================================================

        // SSE endpoint for legacy MCP clients
        this.app.get('/sse', async (req: Request, res: Response) => {
            // Same DNS-rebinding protection as /mcp (previously only /mcp was guarded)
            if (!this.checkOrigin(req, res)) {
                return;
            }
            this.logger.info('Legacy SSE: Establishing connection');

            // Set headers for SSE
            res.setHeader('Content-Type', 'text/event-stream');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');

            try {
                const transport = new SSEServerTransport(
                    '/messages',
                    res as unknown as ServerResponse<IncomingMessage>
                );

                const sessionId = transport.sessionId;
                this.logger.info(`Legacy SSE: New connection sessionId=${sessionId}`);
                this.legacyTransports[sessionId] = transport;
                this.initSessionMetadata(sessionId, 'sse', req);

                // Set up heartbeat to keep connection alive
                const heartbeatInterval = setInterval(() => {
                    try {
                        if (!res.writableEnded) {
                            res.write(': heartbeat\n\n');
                        }
                    } catch (e) {
                        // Connection closed
                        clearInterval(heartbeatInterval);
                    }
                }, 15000);

                res.on('close', () => {
                    this.logger.info(`Legacy SSE: Connection closed sessionId=${sessionId}`);
                    clearInterval(heartbeatInterval);
                    delete this.legacyTransports[sessionId];
                    this.retireSession(sessionId);
                });

                res.on('error', (err) => {
                    this.logger.error(`Legacy SSE: Connection error sessionId=${sessionId}`, err);
                    clearInterval(heartbeatInterval);
                    delete this.legacyTransports[sessionId];
                    this.retireSession(sessionId);
                });

                // Create per-session McpServer and connect to transport
                const server = this.createServerForSession(sessionId);
                await server.connect(transport);
            } catch (error) {
                this.logger.error('Legacy SSE: Failed to establish connection:', error);
                if (!res.headersSent) {
                    res.status(500).send('Failed to establish SSE connection');
                }
            }
        });

        // POST /sse - Redirect to Streamable HTTP or inform about legacy mode
        this.app.post('/sse', (req: Request, res: Response) => {
            this.logger.debug('POST /sse received - redirecting to /mcp endpoint');
            // Redirect to the new Streamable HTTP endpoint
            res.redirect(307, '/mcp');
        });

        // Messages endpoint for legacy SSE transport
        this.app.post('/messages', async (req: Request, res: Response) => {
            if (!this.checkOrigin(req, res)) {
                return;
            }

            const sessionId = req.query.sessionId as string;

            if (!sessionId) {
                res.status(400).json({ error: 'Missing sessionId parameter' });
                return;
            }

            const transport = this.legacyTransports[sessionId];
            if (!transport) {
                res.status(400).json({ error: `No transport found for sessionId ${sessionId}` });
                return;
            }

            if (this.isInitializeRequest(req.body)) {
                this.setClientInfo(sessionId, clientInfoFromInitialize(req.body));
            }

            // Track activity
            if (req.body?.method) {
                let activity = req.body.method;
                if (activity === 'tools/call' && req.body.params?.name) {
                    activity += `: ${req.body.params.name}`;
                }
                this.trackActivity(sessionId, activity);
            }

            this.logger.debug(`Legacy SSE: Message received for sessionId=${sessionId}`);
            // CRITICAL: pass req.body as parsedBody. express.json() has already
            // consumed the request stream, so without this the SDK would try to
            // re-read an exhausted stream and fail with an empty body.
            await transport.handlePostMessage(req, res, req.body);
        });

    }

    private installJsonRpcIdResponseRewriter(res: Response): void {
        const rewriteChunk = (chunk: any, encoding?: BufferEncoding): any => {
            if (typeof chunk === 'string') {
                return restoreJsonRpcResponseIds(chunk);
            }
            if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array) {
                const text = Buffer.from(chunk).toString(encoding || 'utf8');
                const rewritten = restoreJsonRpcResponseIds(text);
                return rewritten === text ? chunk : Buffer.from(rewritten, encoding || 'utf8');
            }
            return chunk;
        };
        const byteLength = (chunk: any, encoding?: BufferEncoding): number | undefined => {
            if (typeof chunk === 'string') {
                return Buffer.byteLength(chunk, encoding || 'utf8');
            }
            if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array) {
                return chunk.byteLength;
            }
            return undefined;
        };
        const adjustContentLength = (original: any, rewritten: any, encoding?: BufferEncoding): void => {
            if (res.headersSent) {
                return;
            }
            const header = res.getHeader('content-length');
            if (header === undefined) {
                return;
            }
            const originalLength = byteLength(original, encoding);
            const rewrittenLength = byteLength(rewritten, encoding);
            if (originalLength !== undefined && rewrittenLength !== undefined &&
                String(header) === String(originalLength)) {
                res.setHeader('Content-Length', String(rewrittenLength));
            }
        };

        const originalWrite = res.write.bind(res);
        const originalEnd = res.end.bind(res);
        const originalWriteHead = res.writeHead.bind(res);

        // Responses to requests whose ids were rewritten must not carry a
        // precomputed Content-Length (the SDK may pass it straight to writeHead).
        // Without it Node falls back to chunked encoding or computes the length
        // of the final rewritten chunk itself.
        const stripContentLength = (headers: any): any => {
            if (Array.isArray(headers)) {
                const out: any[] = [];
                if (headers.length && Array.isArray(headers[0])) {
                    return headers.filter((pair: any[]) => String(pair[0]).toLowerCase() !== 'content-length');
                }
                for (let k = 0; k + 1 < headers.length; k += 2) {
                    if (String(headers[k]).toLowerCase() !== 'content-length') {
                        out.push(headers[k], headers[k + 1]);
                    }
                }
                return out;
            }
            if (headers && typeof headers === 'object') {
                const out: Record<string, any> = {};
                for (const key of Object.keys(headers)) {
                    if (key.toLowerCase() !== 'content-length') {
                        out[key] = headers[key];
                    }
                }
                return out;
            }
            return headers;
        };

        (res as any).writeHead = (statusCode: number, reason?: any, headers?: any) => {
            if ((res as any).__tabbyMcpIdsRewritten) {
                res.removeHeader('content-length');
                if (typeof reason === 'string') {
                    return originalWriteHead(statusCode, reason, stripContentLength(headers));
                }
                return originalWriteHead(statusCode, stripContentLength(reason));
            }
            return originalWriteHead(statusCode, reason, headers);
        };

        (res as any).write = (chunk: any, encoding?: any, callback?: any) => {
            if (typeof encoding === 'function') {
                callback = encoding;
                encoding = undefined;
            }
            const rewritten = rewriteChunk(chunk, encoding);
            if (rewritten !== chunk) {
                adjustContentLength(chunk, rewritten, encoding);
            }
            if (callback) {
                return originalWrite(rewritten, encoding, callback);
            }
            return encoding ? originalWrite(rewritten, encoding) : originalWrite(rewritten);
        };

        (res as any).end = (chunk?: any, encoding?: any, callback?: any) => {
            if (typeof chunk === 'function') {
                callback = chunk;
                chunk = undefined;
                encoding = undefined;
            } else if (typeof encoding === 'function') {
                callback = encoding;
                encoding = undefined;
            }
            const rewritten = chunk === undefined ? chunk : rewriteChunk(chunk, encoding);
            if (chunk !== undefined && rewritten !== chunk) {
                adjustContentLength(chunk, rewritten, encoding);
            }
            if (callback) {
                if (chunk === undefined) {
                    return originalEnd(callback);
                }
                return originalEnd(rewritten, encoding, callback);
            }
            if (chunk === undefined) {
                return originalEnd();
            }
            return encoding ? originalEnd(rewritten, encoding) : originalEnd(rewritten);
        };
    }

    public async createApiKey(name: string): Promise<string> {
        const generated = generateMcpApiKey(name);
        const authentication = this.getAuthenticationConfig();
        authentication.apiKeys.push(generated.record);
        await this.config.save();
        return generated.secret;
    }

    public async revokeApiKey(id: string): Promise<void> {
        const key = this.getAuthenticationConfig().apiKeys.find(item => item.id === id);
        if (key && !key.revokedAt) {
            key.revokedAt = new Date().toISOString();
            await this.config.save();
        }
    }

    public listApiKeys(): McpApiKey[] {
        return this.getAuthenticationConfig().apiKeys.map(key => ({ ...key }));
    }

    private getAuthenticationConfig(): { enabled: boolean; apiKeys: McpApiKey[] } {
        const mcp = this.config.store.mcp as any;
        if (!mcp.authentication) {
            mcp.authentication = { enabled: false, apiKeys: [] };
        }
        if (!Array.isArray(mcp.authentication.apiKeys)) {
            mcp.authentication.apiKeys = [];
        }
        return mcp.authentication;
    }

    private authenticateRequest(req: Request, res: Response): boolean {
        const authentication = this.getAuthenticationConfig();
        // Require a key if either the configured or the currently bound address is non-loopback,
        // so changing the setting without restarting never drops authentication early.
        const wideBind = this.getBindAddress() !== '127.0.0.1'
            || (this.activeBindAddress !== undefined && this.activeBindAddress !== '127.0.0.1');
        if (!authentication.enabled && !wideBind) {
            return true;
        }
        const header = req.headers.authorization;
        const secret = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
        const key = authentication.apiKeys.find(item => !item.revokedAt && matchesMcpApiKey(secret, item.keyHash));
        if (!key) {
            res.status(401).json({ error: 'Authentication required' });
            return false;
        }
        key.lastUsedAt = new Date().toISOString();
        return true;
    }

    /**
     * Shared Origin validation for all MCP endpoints (DNS rebinding protection).
     * Requests without an Origin header (curl, local CLI bridges) are allowed.
     * Returns false if the response has already been rejected.
     */
    private checkOrigin(req: Request, res: Response): boolean {
        const origin = req.headers.origin;
        if (origin && !this.isValidOrigin(origin, req.socket.localPort)) {
            this.logger.warn(`Rejected request with invalid origin: ${origin}`);
            res.status(403).json({ error: 'Invalid origin' });
            return false;
        }
        return true;
    }

    /**
     * Configured listen address. Invalid values fall back to loopback.
     * 0.0.0.0 means every interface (needed for WSL); it is never the default.
     */
    public getBindAddress(): string {
        const raw = String(this.config.store.mcp?.bindAddress || '127.0.0.1').trim();
        if (raw === '0.0.0.0' || raw === '127.0.0.1') {
            return raw;
        }
        const parts = raw.split('.');
        const ipv4 = parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255);
        return ipv4 ? raw : '127.0.0.1';
    }

    /** Address clients on this machine should use in the MCP URL. */
    public getAdvertisedHost(): string {
        const bindAddress = this.getBindAddress();
        if (bindAddress !== '0.0.0.0') {
            return bindAddress;
        }

        const addresses = Object.values(os.networkInterfaces())
            .flatMap(items => items || [])
            .filter(item => item.family === 'IPv4' && !item.internal)
            .map(item => item.address);
        const preferredAddress = addresses.find(address => this.getIpv4Priority(address) === 1)
            || addresses.find(address => this.getIpv4Priority(address) === 2)
            || addresses.find(address => this.getIpv4Priority(address) === 3);
        return preferredAddress || addresses[0] || '127.0.0.1';
    }

    /**
     * Same-host address for probing/handing over a previous instance on the configured port.
     * A specific bind address is not reachable via 127.0.0.1, so probe that address instead.
     */
    private getLocalProbeHost(): string {
        const bindAddress = this.getBindAddress();
        return bindAddress === '0.0.0.0' ? '127.0.0.1' : bindAddress;
    }

    private getIpv4Priority(address: string): number {
        const parts = address.split('.').map(Number);
        if (parts.length !== 4) {
            return 0;
        }
        if (parts[0] === 192 && parts[1] === 168) {
            return 1;
        }
        if (parts[0] === 10) {
            return 2;
        }
        if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) {
            return 3;
        }
        return 0;
    }

    private isAllowedHostname(hostname: string): boolean {
        const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
        if (normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1') {
            return true;
        }
        const configuredHostnames = this.config?.store?.mcp?.allowedHostnames;
        if (Array.isArray(configuredHostnames)) {
            const allowed = configuredHostnames
                .filter((entry: unknown): entry is string => typeof entry === 'string')
                .map((entry: string) => entry.trim().replace(/^\[|\]$/g, '').toLowerCase())
                .filter((entry: string) => entry.length > 0);
            if (allowed.includes(normalized)) {
                return true;
            }
        }
        const bindAddress = this.getBindAddress();
        if (bindAddress !== '0.0.0.0' && bindAddress !== '127.0.0.1') {
            return normalized === bindAddress;
        }
        if (bindAddress !== '0.0.0.0') {
            return false;
        }
        // All-interfaces: accept IP literals so WSL/LAN clients work, but reject
        // DNS names so a rebinding page cannot call the unauthenticated API.
        const parts = normalized.split('.');
        return parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255);
    }

    /**
     * Host header validation. Loopback is the default. A wider bind still rejects
     * DNS hostnames, which is the DNS-rebinding case.
     */
    private checkHost(req: Request, res: Response): boolean {
        const host = req.headers.host;
        try {
            const parsed = new URL(`http://${host || ''}`);
            const validPort = parsed.port === String(req.socket.localPort || this.config.store.mcp?.port || 3001);
            if (this.isAllowedHostname(parsed.hostname) && validPort) {
                return true;
            }
        } catch {
            // Reject malformed Host headers below.
        }

        this.logger.warn(`Rejected request with invalid Host header: ${host || '(missing)'}`);
        res.status(403).json({ error: 'Invalid host' });
        return false;
    }

    /** True only for connections originating from this machine's loopback stack */
    private isLoopbackRequest(req: Request): boolean {
        const address = req.socket.remoteAddress;
        return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
    }

    /**
     * Handover is loopback when we listen on loopback or every interface.
     * A specific bind address is not reachable via 127.0.0.1, so the same-host
     * connection to that address is accepted too. The control token is still required.
     */
    private isControlPlaneRequest(req: Request): boolean {
        if (this.isLoopbackRequest(req)) {
            return true;
        }
        const bindAddress = this.getBindAddress();
        if (bindAddress === '127.0.0.1' || bindAddress === '0.0.0.0') {
            return false;
        }
        const address = req.socket.remoteAddress;
        return address === bindAddress || address === `::ffff:${bindAddress}`;
    }

    /**
     * Validate origin header for security
     */
    private isValidOrigin(origin: string, localPort: number | undefined): boolean {
        try {
            const url = new URL(origin);
            const validProtocol = url.protocol === 'http:' || url.protocol === 'https:';
            const validPort = url.port === String(localPort || this.config.store.mcp?.port || 3001);
            return validProtocol && this.isAllowedHostname(url.hostname) && validPort;
        } catch {
            return false;
        }
    }

    /** JSON-RPC initialize detection (single message or batch) */
    private isInitializeRequest(body: any): boolean {
        if (Array.isArray(body)) {
            return body.some(msg => msg?.method === 'initialize');
        }
        return body?.method === 'initialize';
    }

    /**
     * Configure HTTP API endpoints for direct tool access
     */
    private configureToolEndpoints(): void {
        if (this.toolEndpointsConfigured) {
            this.logger.debug('Tool endpoints already configured, skipping');
            return;
        }
        this.toolCategories.forEach(category => {
            category.mcpTools.forEach(tool => {
                this.app.post(`/api/tool/${tool.name}`, async (req: Request, res: Response) => {
                    if (!this.checkOrigin(req, res)) {
                        return;
                    }
                    if (this.config.store.mcp?.directToolApi?.enabled !== true) {
                        res.status(404).json({
                            error: 'Direct tool API is disabled',
                            hint: 'Use the MCP /mcp endpoint instead.'
                        });
                        return;
                    }
                    if (!this.isToolEnabled(tool.name)) {
                        res.status(404).json({
                            error: `Tool not available: ${tool.name}`,
                            hint: 'The corresponding feature may be disabled in Settings → MCP.'
                        });
                        return;
                    }
                    try {
                        this.logger.info(`API call: ${tool.name}`, req.body);
                        const result = await tool.handler(req.body, {});
                        res.json(result);
                    } catch (error: any) {
                        this.logger.error(`Tool ${tool.name} error:`, error);
                        res.status(500).json({ error: error.message });
                    }
                });
            });
        });
        this.toolEndpointsConfigured = true;
        this.logger.info(`Configured ${this.toolCategories.reduce((s, c) => s + c.mcpTools.length, 0)} tool API endpoints`);
    }

    /**
     * Start the MCP server.
     *
     * Issue #5: after an unclean Tabby shutdown, the previous process (or the OS
     * TIME_WAIT state / the renderer reusing the port) can still hold the port
     * when the plugin boots again. Instead of failing permanently on the first
     * EADDRINUSE, retry with backoff - the port is usually released within a
     * few seconds. The server also binds to 127.0.0.1 only, so it never
     * competes for (or exposes itself on) non-loopback interfaces.
     */
    public startServer(port?: number): Promise<void> {
        if (this.isRunning) {
            this.logger.warn('MCP server is already running');
            return Promise.resolve();
        }
        if (this.startPromise) {
            return this.startPromise;
        }

        const generation = ++this.lifecycleGeneration;
        const pending = this.startServerInternal(port, generation);
        this.startPromise = pending;
        void pending.then(
            () => {
                if (this.startPromise === pending) this.startPromise = undefined;
            },
            () => {
                if (this.startPromise === pending) this.startPromise = undefined;
            }
        );
        return pending;
    }

    private async startServerInternal(port: number | undefined, generation: number): Promise<void> {
        const serverPort = port || this.config.store.mcp?.port || 3001;
        this.assertStartActive(generation);
        await this.ensureControlToken();
        this.assertStartActive(generation);

        // Must run after tool categories have been registered by McpModule.
        this.configureToolEndpoints();

        const maxAttempts = 5;
        const retryDelayMs = 1500;
        let lastError: any;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            this.assertStartActive(generation);
            try {
                await this.listenOnce(serverPort, generation);
                return;
            } catch (err: any) {
                lastError = err;
                this.assertStartActive(generation);
                if (err?.code !== 'EADDRINUSE') {
                    this.logger.error('Server error:', err);
                    throw err;
                }

                const stale = await this.isStaleMcpInstance(serverPort);
                this.assertStartActive(generation);
                if (stale) {
                    this.logger.warn(`Port ${serverPort} is used by another Tabby MCP server instance. Requesting graceful handover (${attempt}/${maxAttempts})...`);
                    await this.requestStaleInstanceShutdown(serverPort);
                } else {
                    this.logger.warn(`Port ${serverPort} is in use by another process; retrying (${attempt}/${maxAttempts})...`);
                }

                if (attempt < maxAttempts) {
                    await new Promise(resolve => setTimeout(resolve, retryDelayMs));
                }
            }
        }

        this.assertStartActive(generation);
        this.logger.error(`Port ${serverPort} is still in use after ${maxAttempts} attempts. Change the port in Settings → MCP, or free the port and restart the server.`);
        throw lastError;
    }

    /** A stop request bumps the generation so a pending start aborts instead of binding */
    private assertStartActive(generation: number): void {
        if (generation !== this.lifecycleGeneration) {
            const error: any = new Error('MCP server start cancelled');
            error.code = 'ECANCELED';
            throw error;
        }
    }

    /**
     * Persist a per-install control token used only for loopback stale-instance
     * handover. Existing installations get one lazily on first server start.
     */
    private async ensureControlToken(): Promise<void> {
        const existing = this.config.store.mcp?.serverControlToken;
        if (typeof existing === 'string' && existing.length >= 32) {
            this.controlToken = existing;
            return;
        }

        this.controlToken = randomUUID() + randomUUID();
        this.config.store.mcp.serverControlToken = this.controlToken;
        try {
            await this.config.save();
        } catch (error) {
            // Keep the in-memory token so this instance still functions. Handover
            // will become available after a later successful config save.
            this.logger.warn('Could not persist MCP control token:', error);
        }
    }

    /** Single bind attempt on the loopback interface */
    private listenOnce(serverPort: number, generation: number): Promise<void> {
        return new Promise((resolve, reject) => {
            const server = http.createServer(this.app);
            let settled = false;

            server.on('connection', (socket: Socket) => {
                this.sockets.add(socket);
                socket.on('close', () => {
                    this.sockets.delete(socket);
                });
            });

            server.on('error', (err: any) => {
                if (settled) {
                    this.logger.error('Server error:', err);
                    return;
                }
                settled = true;
                this.isRunning = false;
                try {
                    server.close();
                } catch {
                    // Nothing to clean up
                }
                reject(err);
            });

            const bindAddress = this.getBindAddress();
            server.listen(serverPort, bindAddress, () => {
                if (generation !== this.lifecycleGeneration) {
                    settled = true;
                    server.close();
                    const error: any = new Error('MCP server start cancelled');
                    error.code = 'ECANCELED';
                    reject(error);
                    return;
                }

                settled = true;
                this.httpServer = server;
                this.activeBindAddress = bindAddress;
                this.isRunning = true;
                this.startReaper();
                const advertised = this.getAdvertisedHost();
                this.logger.info(`MCP server started on ${bindAddress}:${serverPort}`);
                this.logger.info(`  Streamable HTTP: http://${advertised}:${serverPort}/mcp`);
                this.logger.info(`  Legacy SSE: http://${advertised}:${serverPort}/sse`);
                resolve();
            });
        });
    }

    /**
     * Probe /health to determine whether the port is held by a previous
     * Tabby MCP instance (which will release it soon) or a foreign process.
     */
    private async isStaleMcpInstance(serverPort: number): Promise<boolean> {
        return new Promise((resolve) => {
            const req = http.get({
                host: this.getLocalProbeHost(),
                port: serverPort,
                path: '/health',
                timeout: 1000
            }, (res) => {
                let body = '';
                res.on('data', chunk => { body += chunk; });
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(body)?.server === 'Tabby MCP');
                    } catch {
                        resolve(false);
                    }
                });
            });
            req.on('error', () => resolve(false));
            req.on('timeout', () => {
                req.destroy();
                resolve(false);
            });
        });
    }

    /** Ask a previous v1.6.3+ instance to release the port */
    private async requestStaleInstanceShutdown(serverPort: number): Promise<boolean> {
        if (!this.controlToken) {
            return false;
        }

        return new Promise((resolve) => {
            const req = http.request({
                host: this.getLocalProbeHost(),
                port: serverPort,
                path: '/internal/shutdown',
                method: 'POST',
                timeout: 1000,
                headers: {
                    'X-Tabby-MCP-Control-Token': this.controlToken,
                    'Content-Length': '0'
                }
            }, (res) => {
                res.resume();
                res.on('end', () => resolve(res.statusCode === 202));
            });
            req.on('error', () => resolve(false));
            req.on('timeout', () => {
                req.destroy();
                resolve(false);
            });
            req.end();
        });
    }

    /**
     * Stop the MCP server
     */
    public async stopServer(): Promise<void> {
        await this.stopServerInternal(false, 'manual stop');
    }

    /**
     * Best-effort synchronous cleanup for window/application shutdown.
     * Avoids awaiting async transport closes during unload while still releasing the port.
     */
    public stopServerSync(reason: string = 'shutdown'): void {
        void this.stopServerInternal(true, reason);
    }

    private async stopServerInternal(forceImmediate: boolean, reason: string): Promise<void> {
        // Cancel any in-flight start so a pending retry loop cannot bind the port
        // after this stop completes.
        ++this.lifecycleGeneration;
        const pendingStart = this.startPromise;
        if (!this.isRunning && pendingStart) {
            try {
                await pendingStart;
            } catch {
                // A stop request intentionally cancels an in-flight start.
            }
        }
        if (!this.isRunning) {
            this.logger.info('MCP server is not running');
            return;
        }

        try {
            // Close all legacy transports
            Object.values(this.legacyTransports).forEach(transport => {
                try {
                    transport.close();
                } catch (e) {
                    // Ignore close errors
                }
            });
            this.legacyTransports = {};

            // Close all streamable transports
            for (const transport of Object.values(this.streamableTransports)) {
                try {
                    if (forceImmediate) {
                        void transport.close().catch(() => undefined);
                    } else {
                        await transport.close();
                    }
                } catch (e) {
                    // Ignore close errors
                }
            }
            this.streamableTransports = {};

            this.sessionMetadata.clear();
            this.lifecycle.clear();
            this.stopReaper();
            const modern = this.modern;
            this.modern = undefined;
            void modern?.close();

            // Clear all per-session servers
            this.sessionServers = {};
            this.logger.debug('Cleared all per-session McpServer instances');

            // Force close all active connections
            if (this.sockets.size > 0) {
                this.logger.info(`Closing ${this.sockets.size} active connections`);
                for (const socket of this.sockets) {
                    socket.destroy();
                }
                this.sockets.clear();
            }

            // Close HTTP server
            if (this.httpServer) {
                const server = this.httpServer;
                this.httpServer = undefined;
                this.activeBindAddress = undefined;
                this.isRunning = false;

                if (forceImmediate) {
                    try {
                        server.close();
                    } catch (e) {
                        // Ignore close errors
                    }
                } else {
                    await new Promise<void>((resolve) => {
                        server.close(() => resolve());
                    });
                }
            } else {
                this.isRunning = false;
            }

            this.logger.info(`MCP server stopped (${reason})`);
        } catch (err) {
            this.logger.error('Error stopping MCP server:', err);
            throw err;
        }
    }

    /**
     * Restart the MCP server
     */
    public async restartServer(): Promise<void> {
        await this.stopServer();
        await this.startServer();
    }

    /**
     * Check if server is running
     */
    public isServerRunning(): boolean {
        return this.isRunning;
    }

    /**
     * Get active connections count
     */
    public getActiveConnections(): number {
        const modernClients = Array.from(this.sessionMetadata.values()).filter(meta => meta.type === 'modern').length;
        return Object.keys(this.legacyTransports).length + Object.keys(this.streamableTransports).length + modernClients;
    }

    // ============================================================
    // CONNECTION MONITORING & MANAGEMENT
    // ============================================================

    private sessionMetadata = new Map<string, {
        id: string,
        type: 'sse' | 'streamable' | 'modern',
        userAgent?: string,
        startTime: number,
        lastActive: number,
        lastActivity: string,
        history: string[], // Last 10 activities
        clientName?: string,
        clientVersion?: string,
        /** Re-created for a returning client after its session had been closed */
        revived?: boolean
    }>();

    private trackActivity(sessionId: string, activity: string) {
        this.lifecycle.touch(sessionId);
        const meta = this.sessionMetadata.get(sessionId);
        if (meta) {
            meta.lastActive = Date.now();
            meta.lastActivity = activity;
            meta.history.unshift(`[${new Date().toLocaleTimeString()}] ${activity}`);
            if (meta.history.length > 10) meta.history.pop();
        }
    }

    private initSessionMetadata(sessionId: string, type: 'sse' | 'streamable' | 'modern', req: Request) {
        this.sessionMetadata.set(sessionId, {
            id: sessionId,
            type,
            userAgent: req.headers['user-agent'],
            startTime: Date.now(),
            lastActive: Date.now(),
            lastActivity: 'Connected',
            history: []
        });
    }

    public getSessions() {
        return Array.from(this.sessionMetadata.values())
            .sort((a, b) => b.lastActive - a.lastActive)
            .map(meta => ({ ...meta, clientLabel: meta.clientName ? this.describeClient(meta.id).label : undefined }));
    }

    public async closeSession(sessionId: string): Promise<boolean> {
        this.logger.info(`Manually closing session: ${sessionId}`);

        let found = false;

        // Try closing streamable transport
        if (this.streamableTransports[sessionId]) {
            try {
                await this.streamableTransports[sessionId].close();
            } catch (e) { }
            delete this.streamableTransports[sessionId];
            found = true;
        }

        // Try closing legacy transport
        if (this.legacyTransports[sessionId]) {
            try {
                this.legacyTransports[sessionId].close();
            } catch (e) { }
            delete this.legacyTransports[sessionId];
            found = true;
        }

        // Release the per-session McpServer as well - for legacy transports the
        // SSE 'close' event may not fire here, which previously leaked the server
        this.retireSession(sessionId);
        return found;
    }
}

export * from '../types/types';
