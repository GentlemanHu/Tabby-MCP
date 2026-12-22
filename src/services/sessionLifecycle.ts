import type { Response } from 'express';

/**
 * Lifecycle bookkeeping for Streamable HTTP sessions.
 *
 * Clients often exit without sending DELETE (process killed, laptop asleep,
 * editor reloaded), so their sessions would otherwise stay in memory forever.
 * A session is idle when no HTTP stream (standalone GET or in-flight POST) is
 * open for it and no request arrived for `idleMs`. Idle sessions are closed;
 * a client that comes back later with the same Mcp-Session-Id gets the session
 * revived transparently instead of a 404 (see reviveStreamableTransport).
 */
export class SessionLifecycle {
    private openStreams = new Map<string, number>();
    private lastSeen = new Map<string, number>();
    /** Client info of closed sessions, so a revived session keeps its name. */
    private retired = new Map<string, ClientInfo>();
    private static readonly RETIRED_LIMIT = 500;
    /** Sessions that keep a standalone event stream open while their client runs. */
    private streaming = new Set<string>();
    /** Every session seen since the server started. */
    private seen = new Set<string>();

    touch(sessionId: string, now = Date.now()): void {
        this.lastSeen.set(sessionId, now);
        this.seen.add(sessionId);
        if (this.seen.size > SessionLifecycle.RETIRED_LIMIT * 4) {
            this.seen.delete(this.seen.values().next().value as string);
        }
    }

    hasSeen(sessionId: string): boolean {
        return this.seen.has(sessionId);
    }

    /**
     * Whether the client of an open session still seems to run: one that kept an event stream is
     * gone as soon as that stream closes; others count until the session is released.
     */
    isPresent(sessionId: string): boolean {
        return this.openStreamCount(sessionId) > 0 || !this.streaming.has(sessionId);
    }

    /** Count an HTTP response as an open stream until it closes. */
    trackResponse(sessionId: string, res: Response, standalone = false): void {
        if (standalone) {
            this.streaming.add(sessionId);
        }
        this.openStreams.set(sessionId, (this.openStreams.get(sessionId) || 0) + 1);
        this.touch(sessionId);
        let done = false;
        const finish = () => {
            if (done) {
                return;
            }
            done = true;
            const left = (this.openStreams.get(sessionId) || 1) - 1;
            if (left > 0) {
                this.openStreams.set(sessionId, left);
            } else {
                this.openStreams.delete(sessionId);
            }
            // The idle clock starts when the last stream closes.
            this.touch(sessionId);
        };
        res.once('close', finish);
        res.once('finish', finish);
    }

    openStreamCount(sessionId: string): number {
        return this.openStreams.get(sessionId) || 0;
    }

    /** Sessions with no open stream and no request for at least `idleMs`. */
    idleSessions(sessionIds: string[], idleMs: number, now = Date.now()): string[] {
        if (!(idleMs > 0)) {
            return [];
        }
        return sessionIds.filter(id =>
            this.openStreamCount(id) === 0 && now - (this.lastSeen.get(id) ?? now) >= idleMs);
    }

    forget(sessionId: string, client?: ClientInfo): void {
        this.openStreams.delete(sessionId);
        this.lastSeen.delete(sessionId);
        this.streaming.delete(sessionId);
        if (client?.name) {
            this.retired.delete(sessionId);
            this.retired.set(sessionId, client);
            if (this.retired.size > SessionLifecycle.RETIRED_LIMIT) {
                const oldest = this.retired.keys().next().value;
                if (oldest !== undefined) {
                    this.retired.delete(oldest);
                }
            }
        }
    }

    /** Name of a client from before a restart, for when it comes back without introducing itself. */
    remember(sessionId: string, client: ClientInfo): void {
        if (!this.retired.has(sessionId)) {
            this.retired.set(sessionId, client);
        }
    }

    retiredClient(sessionId: string): ClientInfo | undefined {
        return this.retired.get(sessionId);
    }

    clear(): void {
        this.openStreams.clear();
        this.lastSeen.clear();
        this.streaming.clear();
        this.seen.clear();
    }
}

export interface ClientInfo {
    name: string;
    version?: string;
}

/** Session ids we accept for revival: visible ASCII, as the MCP spec requires, bounded length. */
export function isRevivableSessionId(sessionId: string | undefined): sessionId is string {
    return typeof sessionId === 'string' && /^[\x21-\x7e]{8,128}$/.test(sessionId);
}

/**
 * Mark a freshly connected Streamable HTTP transport as already initialized
 * under `sessionId`, so requests from a client whose session was closed (idle
 * timeout, Tabby restart) are served instead of answered with 404.
 *
 * Uses SDK internals (pinned @modelcontextprotocol/sdk 1.32.2, covered by
 * scripts/transport-test.js). Returns false if they are not there, in which
 * case the caller answers 404 as before.
 */
export function reviveStreamableTransport(transport: unknown, sessionId: string): boolean {
    const outer = transport as any;
    const inner = outer?._webStandardTransport ?? outer;
    if (!inner || typeof inner._initialized !== 'boolean' || inner._initialized) {
        return false;
    }
    inner.sessionId = sessionId;
    inner._initialized = true;
    return outer.sessionId === sessionId;
}

/** Best-effort client name from a User-Agent such as "claude-code/2.1.3 (cli)". */
export function clientNameFromUserAgent(userAgent: string | undefined): string | undefined {
    const token = (userAgent || '').trim().split(/\s+/)[0] || '';
    const name = token.split('/')[0];
    if (!name || /^(mozilla|node|undici|node-fetch|axios|python-httpx|python-requests|go-http-client)$/i.test(name)) {
        return undefined;
    }
    return name.slice(0, 40);
}

/** clientInfo of an initialize request (single message or batch). */
export function clientInfoFromInitialize(body: any): ClientInfo | undefined {
    const messages = Array.isArray(body) ? body : [body];
    const init = messages.find(message => message?.method === 'initialize');
    const info = init?.params?.clientInfo;
    if (!info || typeof info.name !== 'string' || !info.name.trim()) {
        return undefined;
    }
    return {
        name: String(info.name).trim().slice(0, 60),
        version: typeof info.version === 'string' ? info.version.slice(0, 30) : undefined
    };
}
