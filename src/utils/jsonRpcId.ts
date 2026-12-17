import { randomUUID } from 'crypto';

/**
 * JSON-RPC allows numeric ids, but the MCP SDK validates them as safe JS
 * integers. Some clients use nanosecond timestamps (> 2^53). We carry such ids
 * through the SDK as an opaque string and restore the exact raw JSON number in
 * the response, so precision is never lost. The same applies to the ids a
 * client refers back to (notifications/cancelled requestId, progress tokens).
 */
const RAW_ID_SENTINEL_PREFIX = `__tabby_mcp_raw_id_${randomUUID()}__:`;

const MAX_SAFE_BIGINT = 9007199254740991n;
const MIN_SAFE_BIGINT = -9007199254740991n;

interface IdRange {
    start: number;
    end: number;
    raw: string;
}

function isUnsafeIntegerToken(token: string): boolean {
    if (!/^-?\d+$/.test(token)) {
        return false;
    }
    try {
        const value = BigInt(token);
        return value > MAX_SAFE_BIGINT || value < MIN_SAFE_BIGINT;
    } catch {
        return false;
    }
}

type ObjectLevel = 'none' | 'message' | 'params' | 'meta';

function findMessageIdRanges(raw: string): IdRange[] {
    const ranges: IdRange[] = [];
    let i = 0;
    const n = raw.length;

    function skipWs(): void {
        while (i < n) {
            const c = raw[i];
            if (c === ' ' || c === '\n' || c === '\r' || c === '\t') {
                i++;
            } else {
                break;
            }
        }
    }

    function skipString(): void {
        i++;
        while (i < n) {
            const c = raw[i++];
            if (c === '\\') {
                i++;
            } else if (c === '"') {
                return;
            }
        }
        throw new Error('Unterminated JSON string');
    }

    function skipPrimitive(): void {
        const start = i;
        while (i < n && !/[\s,\]}]/.test(raw[i])) {
            i++;
        }
        if (i === start) {
            throw new Error('Invalid JSON primitive');
        }
    }

    function skipValue(): void {
        skipWs();
        const c = raw[i];
        if (c === '"') {
            skipString();
        } else if (c === '{') {
            parseObject('none');
        } else if (c === '[') {
            parseArray(false);
        } else {
            skipPrimitive();
        }
    }

    function parseIdValue(): void {
        skipWs();
        const c = raw[i];
        if (c === '"') {
            skipString();
            return;
        }
        if (c === '{' || c === '[') {
            skipValue();
            return;
        }
        const start = i;
        skipPrimitive();
        const token = raw.slice(start, i);
        if (isUnsafeIntegerToken(token)) {
            ranges.push({ start, end: i, raw: token });
        }
    }

    function parseNested(level: ObjectLevel): void {
        skipWs();
        if (raw[i] === '{') {
            parseObject(level);
        } else {
            skipValue();
        }
    }

    function parseMember(level: ObjectLevel, key: string): void {
        if (level === 'message') {
            if (key === 'id') {
                parseIdValue();
            } else if (key === 'params') {
                parseNested('params');
            } else {
                skipValue();
            }
        } else if (level === 'params') {
            // notifications/cancelled carries the original request id; progress
            // tokens are echoed back in notifications/progress.
            if (key === 'requestId' || key === 'progressToken') {
                parseIdValue();
            } else if (key === '_meta') {
                parseNested('meta');
            } else {
                skipValue();
            }
        } else if (level === 'meta' && key === 'progressToken') {
            parseIdValue();
        } else {
            skipValue();
        }
    }

    function parseObject(level: ObjectLevel): void {
        i++; // {
        skipWs();
        if (raw[i] === '}') {
            i++;
            return;
        }
        while (i < n) {
            skipWs();
            if (raw[i] !== '"') {
                throw new Error('Invalid JSON object key');
            }
            const keyStart = i;
            skipString();
            const key = JSON.parse(raw.slice(keyStart, i));
            skipWs();
            if (raw[i] !== ':') {
                throw new Error('Invalid JSON object');
            }
            i++;
            skipWs();
            parseMember(level, key);
            skipWs();
            if (raw[i] === ',') {
                i++;
                continue;
            }
            if (raw[i] === '}') {
                i++;
                return;
            }
            throw new Error('Invalid JSON object');
        }
        throw new Error('Unterminated JSON object');
    }

    function parseArray(collectIds: boolean): void {
        i++; // [
        skipWs();
        if (raw[i] === ']') {
            i++;
            return;
        }
        while (i < n) {
            skipWs();
            if (collectIds && raw[i] === '{') {
                parseObject('message');
            } else {
                skipValue();
            }
            skipWs();
            if (raw[i] === ',') {
                i++;
                continue;
            }
            if (raw[i] === ']') {
                i++;
                return;
            }
            throw new Error('Invalid JSON array');
        }
        throw new Error('Unterminated JSON array');
    }

    skipWs();
    if (raw[i] === '{') {
        parseObject('message');
    } else if (raw[i] === '[') {
        parseArray(true);
    } else {
        skipValue();
    }
    return ranges;
}

export function transformJsonRpcRequestIds(rawBody: string): { text: string; changed: boolean } {
    let ranges: IdRange[];
    try {
        ranges = findMessageIdRanges(rawBody);
    } catch {
        return { text: rawBody, changed: false };
    }
    if (ranges.length === 0) {
        return { text: rawBody, changed: false };
    }

    let text = '';
    let cursor = 0;
    for (const range of ranges) {
        text += rawBody.slice(cursor, range.start);
        text += JSON.stringify(`${RAW_ID_SENTINEL_PREFIX}${range.raw}`);
        cursor = range.end;
    }
    text += rawBody.slice(cursor);
    return { text, changed: true };
}

const RESPONSE_ID_REGEX = new RegExp(
    `"${RAW_ID_SENTINEL_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(-?\\d+)"`,
    'g'
);

export function restoreJsonRpcResponseIds(payload: string): string {
    if (!payload.includes(RAW_ID_SENTINEL_PREFIX)) {
        return payload;
    }
    return payload.replace(RESPONSE_ID_REGEX, '$1');
}
