/** Names and colors that tell AI clients apart in the tab bar, terminals and settings. */

/** The program behind a client name: "openai-mcp (Codex)" and "openai-mcp" are the same one. */
export function clientKind(name: string): string {
    return name.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
}

export interface NamedClient {
    name: string;
    /** Name with a number when several clients of that name are connected: "claude-code #2" */
    label?: string;
}

/** What the user changed for a program (Settings → MCP → Appearance). */
export interface ClientStyle {
    kind: string;
    name?: string;
    /** #rrggbb */
    color?: string;
}

/** Programs users know under another name than the one they send, with a hue of their own. */
const KNOWN: Array<[RegExp, string, number]> = [
    [/^claude/, 'Claude', 18],
    [/^(openai|codex)/, 'Codex', 165],
    [/^gemini/, 'Gemini', 215],
    [/^cursor/, 'Cursor', 265],
    [/^windsurf/, 'Windsurf', 190],
    [/^(cline|roo)/, 'Cline', 330],
    [/^(visual studio code|vscode|github-copilot|copilot)/, 'VS Code', 205]
];

/** Hue step between windows of one program: far from the first and from each other. */
const WINDOW_HUE_STEP = 67;
const SATURATION = 68;
const LIGHTNESS = 66;

let readStyles: () => ClientStyle[] = () => [];

/** Where the user's names and colors come from; read on every use, so changes show at once. */
export function useClientStyles(read: () => ClientStyle[] | undefined): void {
    readStyles = () => {
        const styles = read();
        return Array.isArray(styles) ? styles : [];
    };
}

export function clientNumberOf(client: NamedClient): number {
    const match = / #(\d+)$/.exec(client.label || '');
    return match ? Number(match[1]) : 1;
}

const known = (kind: string) => KNOWN.find(([pattern]) => pattern.test(kind));
const styleOf = (kind: string) => readStyles().find(style => style?.kind === kind);

/** Name without the user's changes. */
export function defaultClientName(client: NamedClient): string {
    return known(clientKind(client.name))?.[1] ?? client.name;
}

/** "Claude", "Claude 2", "Codex"; other programs keep the name they send. */
export function clientDisplayName(client: NamedClient): string {
    const number = clientNumberOf(client);
    return (styleOf(clientKind(client.name))?.name?.trim() || defaultClientName(client)) + (number > 1 ? ` ${number}` : '');
}

/** "C", "C2": for a crowded tab bar. */
export function clientInitial(client: NamedClient): string {
    const number = clientNumberOf(client);
    return (Array.from(clientDisplayName(client))[0] || '?').toUpperCase() + (number > 1 ? number : '');
}

function hslOf(client: NamedClient): [number, number, number] {
    const kind = clientKind(client.name);
    const shift = (clientNumberOf(client) - 1) * WINDOW_HUE_STEP;
    const chosen = parseHex(styleOf(kind)?.color);
    if (chosen) {
        // Windows of one program stay different, also with a gray or very dark color
        return shift ? [(chosen[0] + shift) % 360, Math.max(chosen[1], 45), Math.max(chosen[2], 45)] : chosen;
    }
    let hue = known(kind)?.[2] ?? -1;
    if (hue < 0) {
        hue = 0;
        for (const char of kind) {
            hue = (hue * 31 + char.charCodeAt(0)) % 360;
        }
    }
    return [(hue + shift) % 360, SATURATION, LIGHTNESS];
}

export function clientColor(client: NamedClient): string {
    const [h, s, l] = hslOf(client);
    return `hsl(${h}, ${s}%, ${l}%)`;
}

/** Text that stays readable on the client's color. */
export function clientTextColor(client: NamedClient): string {
    const [r, g, b] = hslToRgb(hslOf(client)).map(value => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? '#111' : '#fff';
}

/** For a color input, which only takes #rrggbb. */
export function clientHex(client: NamedClient): string {
    return '#' + hslToRgb(hslOf(client)).map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('');
}

/** Tabs with the same key belong together. A restarted program continues the group it had. */
export function clientGroupKey(client: NamedClient): string {
    return `${clientKind(client.name)}#${clientNumberOf(client)}`;
}

function parseHex(color: string | undefined): [number, number, number] | undefined {
    const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || '');
    if (!match) {
        return undefined;
    }
    const [r, g, b] = match.slice(1).map(part => parseInt(part, 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min, l = (max + min) / 2;
    const s = delta ? delta / (1 - Math.abs(2 * l - 1)) : 0;
    const h = !delta ? 0 : max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    return [Math.round(h * 60), Math.round(s * 100), Math.round(l * 100)];
}

function hslToRgb([h, s, l]: [number, number, number]): number[] {
    const a = s / 100 * Math.min(l / 100, 1 - l / 100);
    return [0, 8, 4].map(n => {
        const k = (n + h / 30) % 12;
        return l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    });
}
