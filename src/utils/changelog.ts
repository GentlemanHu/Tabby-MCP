/**
 * CHANGELOG.md parsing and a small, escaping Markdown renderer for the
 * release notes view. Only the constructs CHANGELOG.md uses are supported:
 * ### headings, nested "-" lists, "> " notes, paragraphs, **bold**, `code`
 * and [links](https://...). All text is HTML-escaped before formatting.
 */

export interface ChangelogEntry {
    version: string;
    date: string;
    body: string;
}

const ENTRY_HEADING = /^## \[([^\]]+)\](?:\s*-\s*(\S+))?\s*$/;

export function parseChangelog(text: string): ChangelogEntry[] {
    const entries: ChangelogEntry[] = [];
    let current: ChangelogEntry | null = null;
    let lines: string[] = [];
    const flush = () => {
        if (current) {
            current.body = lines.join('\n').trim();
            entries.push(current);
        }
    };
    for (const line of (text || '').split(/\r?\n/)) {
        const match = ENTRY_HEADING.exec(line);
        if (match) {
            flush();
            current = { version: match[1].trim().replace(/^v/, ''), date: match[2] || '', body: '' };
            lines = [];
        } else if (current) {
            lines.push(line);
        }
    }
    flush();
    return entries;
}

const README_SECTION = /^## .*(更新日志|Changelog)\s*$/;
const README_ENTRY = /^### v?(\d+\.\d+\.\d+[\w.-]*)\s*\(([\d-]+)\)/;

/**
 * Changelog entries of a README ("## 📝 更新日志" / "## 📝 Changelog" with
 * "### v1.9.0 (2026-12-09)" headings). README_CN.md carries the Chinese notes.
 */
export function parseReadmeChangelog(text: string): ChangelogEntry[] {
    const entries: ChangelogEntry[] = [];
    let inSection = false;
    let current: ChangelogEntry | null = null;
    let lines: string[] = [];
    const flush = () => {
        if (current) {
            current.body = lines.join('\n').trim().replace(/(^|\n)-{3,}\s*$/, '').trim();
            entries.push(current);
            current = null;
        }
    };
    for (const line of (text || '').split(/\r?\n/)) {
        if (/^## /.test(line)) {
            flush();
            inSection = README_SECTION.test(line);
            continue;
        }
        if (!inSection) {
            continue;
        }
        const match = README_ENTRY.exec(line);
        if (match) {
            flush();
            current = { version: match[1], date: match[2], body: '' };
            lines = [];
        } else if (current) {
            lines.push(line);
        }
    }
    flush();
    return entries;
}

/** Prefer localized entries, falling back to the English changelog per version. */
export function mergeLocalized(english: ChangelogEntry[], localized: ChangelogEntry[]): ChangelogEntry[] {
    const byVersion = new Map(localized.map(entry => [entry.version, entry]));
    return english.map(entry => {
        const local = byVersion.get(entry.version);
        return local && local.body ? { ...entry, body: local.body } : entry;
    });
}

interface ParsedVersion {
    numbers: number[];
    pre: string[];
}

function parseVersion(value: string): ParsedVersion {
    const [core, ...rest] = value.replace(/^v/, '').split('-');
    return {
        numbers: core.split('.').map(part => parseInt(part, 10) || 0),
        pre: rest.length ? rest.join('-').split('.') : []
    };
}

/** Semver ordering; a prerelease sorts before its release (1.9.0-rc.1 < 1.9.0). */
export function compareVersions(a: string, b: string): number {
    const left = parseVersion(a);
    const right = parseVersion(b);
    for (let i = 0; i < 3; i++) {
        const diff = (left.numbers[i] || 0) - (right.numbers[i] || 0);
        if (diff !== 0) {
            return diff < 0 ? -1 : 1;
        }
    }
    if (!left.pre.length || !right.pre.length) {
        return left.pre.length === right.pre.length ? 0 : (left.pre.length ? -1 : 1);
    }
    for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
        const l = left.pre[i];
        const r = right.pre[i];
        if (l === undefined || r === undefined) {
            return l === undefined ? -1 : 1;
        }
        const ln = /^\d+$/.test(l) ? Number(l) : NaN;
        const rn = /^\d+$/.test(r) ? Number(r) : NaN;
        if (!isNaN(ln) && !isNaN(rn) && ln !== rn) {
            return ln < rn ? -1 : 1;
        }
        if (l !== r) {
            return l < r ? -1 : 1;
        }
    }
    return 0;
}

/** Entries newer than `after` up to and including `upTo`, newest first. */
export function entriesBetween(entries: ChangelogEntry[], after: string, upTo: string): ChangelogEntry[] {
    return entries
        .filter(entry => compareVersions(entry.version, after) > 0 && compareVersions(entry.version, upTo) <= 0)
        .sort((x, y) => compareVersions(y.version, x.version));
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderInline(text: string): string {
    const codes: string[] = [];
    let html = escapeHtml(text).replace(/`([^`]+)`/g, (_m, code: string) => {
        codes.push(`<code>${code}</code>`);
        return `\u0000${codes.length - 1}\u0000`;
    });
    html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label: string, url: string) =>
        `<a href="${url}">${label}</a>`);
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return html.replace(/\u0000(\d+)\u0000/g, (_m, index: string) => codes[Number(index)]);
}

export function renderChangelogMarkdown(markdown: string): string {
    const out: string[] = [];
    const listStack: number[] = [];
    let paragraph: string[] = [];
    let quote: string[] = [];
    let openItem = false;

    const closeParagraph = () => {
        if (paragraph.length) {
            out.push(`<p>${renderInline(paragraph.join(' '))}</p>`);
            paragraph = [];
        }
    };
    const closeQuote = () => {
        if (quote.length) {
            out.push(`<blockquote>${renderInline(quote.join(' '))}</blockquote>`);
            quote = [];
        }
    };
    const closeLists = (depth = -1) => {
        while (listStack.length && listStack[listStack.length - 1] > depth) {
            if (openItem) {
                out.push('</li>');
                openItem = false;
            }
            out.push('</ul>');
            listStack.pop();
            openItem = listStack.length > 0;
        }
    };

    for (const rawLine of markdown.split(/\r?\n/)) {
        const line = rawLine.replace(/\s+$/, '');
        if (!line.trim()) {
            closeParagraph();
            closeQuote();
            continue;
        }
        const item = /^(\s*)[-*]\s+(.*)$/.exec(line);
        const heading = /^#{3,6}\s+(.*)$/.exec(line);
        if (heading) {
            closeParagraph();
            closeQuote();
            closeLists();
            out.push(`<h5>${renderInline(heading[1])}</h5>`);
        } else if (line.startsWith('>')) {
            closeParagraph();
            closeLists();
            quote.push(line.replace(/^>\s?/, ''));
        } else if (item) {
            closeParagraph();
            closeQuote();
            const depth = Math.floor(item[1].length / 2);
            if (!listStack.length || depth > listStack[listStack.length - 1]) {
                out.push('<ul>');
                listStack.push(depth);
            } else {
                closeLists(depth);
                if (openItem) {
                    out.push('</li>');
                }
            }
            out.push(`<li>${renderInline(item[2])}`);
            openItem = true;
        } else if (listStack.length && /^\s+/.test(line)) {
            // Continuation of the previous list item.
            out.push(' ' + renderInline(line.trim()));
        } else {
            closeQuote();
            closeLists();
            paragraph.push(line.trim());
        }
    }
    closeParagraph();
    closeQuote();
    closeLists();
    return out.join('');
}
