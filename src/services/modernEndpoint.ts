import type { IncomingMessage, ServerResponse } from 'http';
import { createMcpHandler, isLegacyRequest, McpServer as ModernMcpServer } from '@modelcontextprotocol/server';
import { toNodeHandler, toWebRequest } from '@modelcontextprotocol/node';
import { clientNameFromUserAgent } from './sessionLifecycle';

/** A tool as registered by the tool categories (zod object schema, handler(args, context)). */
export interface ModernToolDefinition {
    name: string;
    description: string;
    schema: any;
    handler: (args: any, context?: any) => any;
}

export interface ModernEndpointOptions {
    name: string;
    version: string;
    /** Tools enabled right now (Settings may hide SFTP / environment detection). */
    tools: () => ModernToolDefinition[];
    logger: { debug(...args: any[]): void; warn(...args: any[]): void };
}

const CLIENT_INFO_META_KEY = 'io.modelcontextprotocol/clientInfo';

/**
 * MCP 2026-07-28 ("modern", stateless) serving on the same /mcp endpoint, next to the
 * 2025-era session-based wiring in McpService (dual-era server, spec "Backward Compatibility").
 *
 * Modern requests carry their protocol version and client info in every request's `_meta`,
 * so there is no session: each request gets a fresh server from the factory, as the
 * official SDK v2 recommends. Legacy traffic (initialize handshake, Mcp-Session-Id, GET
 * streams, DELETE) keeps going to the existing session wiring; `isLegacyRequest` is the
 * SDK's own classifier, so both sides always agree on which era a request belongs to.
 */
export class ModernMcpEndpoint {
    private readonly handler: ReturnType<typeof createMcpHandler>;
    private readonly nodeHandler: (req: IncomingMessage, res: ServerResponse, parsedBody?: unknown) => Promise<void>;

    constructor(private options: ModernEndpointOptions) {
        this.handler = createMcpHandler(() => this.buildServer(), {
            legacy: 'reject',
            onerror: error => this.options.logger.debug('[MCP 2026-07-28]', error?.message || error)
        });
        this.nodeHandler = toNodeHandler(this.handler) as any;
    }

    /** True for 2026-07-28 requests; everything else stays on the 2025-era session wiring. */
    async accepts(req: IncomingMessage, parsedBody: unknown): Promise<boolean> {
        if (req.method !== 'POST') {
            return false;
        }
        try {
            const request = await toWebRequest(req as any, parsedBody);
            return !(await isLegacyRequest(request, parsedBody));
        } catch (error) {
            this.options.logger.debug('[MCP 2026-07-28] Could not classify request:', error);
            return false;
        }
    }

    handle(req: IncomingMessage, res: ServerResponse, parsedBody: unknown): Promise<void> {
        return this.nodeHandler(req, res, parsedBody);
    }

    async close(): Promise<void> {
        try {
            await this.handler.close();
        } catch {
            // Nothing in flight
        }
    }

    private buildServer(): ModernMcpServer {
        const server = new ModernMcpServer({ name: this.options.name, version: this.options.version });
        for (const tool of this.options.tools()) {
            (server as any).registerTool(
                tool.name,
                { description: tool.description, inputSchema: tool.schema },
                (args: any, ctx: any) => tool.handler(args ?? {}, this.toToolContext(ctx))
            );
        }
        return server;
    }

    /** The context shape the tool handlers already use on the 2025-era path. */
    private toToolContext(ctx: any): any {
        // The SDK moves the request envelope (protocol version, client info, capabilities) out of _meta.
        const info = ctx?.mcpReq?.envelope?.[CLIENT_INFO_META_KEY] || ctx?.mcpReq?._meta?.[CLIENT_INFO_META_KEY];
        const userAgent = ctx?.http?.req?.headers?.get?.('user-agent') || undefined;
        const name = (typeof info?.name === 'string' && info.name.trim())
            ? String(info.name).trim().slice(0, 60)
            : clientNameFromUserAgent(userAgent) || 'MCP client';
        return {
            signal: ctx?.mcpReq?.signal,
            requestId: ctx?.mcpReq?.id,
            // No session in this era: requests from the same client name count as one client.
            mcpClient: { sessionId: `modern:${name}`, name },
            protocolEra: 'modern'
        };
    }
}
