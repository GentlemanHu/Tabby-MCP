/**
 * DOM overlay drawn inside a terminal tab while AI clients use it (Issue #22):
 * a frame around the terminal and a small status chip in the top-right corner.
 * Styles live in styles.scss (.mcp-ai-*).
 */

export type OverlayLevel = 'busy' | 'recent' | 'opened' | 'blocked' | 'none';

export interface OverlayView {
    level: OverlayLevel;
    /** Color of the client; the theme's accent color if not given */
    color?: string;
    textColor?: string;
    /** Parts the user switched off */
    hideFrame?: boolean;
    hideChip?: boolean;
    /** Main chip text, e.g. "Claude Code · exec_command · 12s" */
    label: string;
    /** Tooltip with the full detail */
    tooltip: string;
    locked: boolean;
    stopLabel?: string;
    takeOverLabel?: string;
}

export interface OverlayActions {
    stop(): void;
    takeOver(): void;
}

export class ActivityOverlay {
    private root?: HTMLElement;
    private frame?: HTMLElement;
    private chip?: HTMLElement;
    private text?: HTMLElement;
    private stopButton?: HTMLButtonElement;
    private takeOverButton?: HTMLButtonElement;
    private nudgeTimer?: ReturnType<typeof setTimeout>;

    constructor(private host: HTMLElement, private actions: OverlayActions) { }

    render(view: OverlayView): void {
        if (view.level === 'none') {
            this.destroy();
            return;
        }
        this.ensure();
        const root = this.root!;
        root.className = `mcp-ai-overlay mcp-ai-${view.level}${view.locked ? ' mcp-ai-locked' : ''}`;
        if (view.color) {
            root.style.setProperty('--mcp-ai-accent', view.color);
            root.style.setProperty('--mcp-ai-accent-text', view.textColor || '#111');
        } else {
            root.style.removeProperty('--mcp-ai-accent');
            root.style.removeProperty('--mcp-ai-accent-text');
        }
        this.frame!.hidden = view.level !== 'busy' || !!view.hideFrame;
        // Without the chip nobody could unlock a locked terminal
        this.chip!.style.display = view.hideChip && !view.locked ? 'none' : '';
        this.text!.textContent = view.label;
        this.chip!.title = view.tooltip;
        this.stopButton!.hidden = view.level !== 'busy' || !view.stopLabel;
        this.stopButton!.textContent = view.stopLabel || '';
        this.takeOverButton!.hidden = view.level !== 'busy' || !view.locked || !view.takeOverLabel;
        this.takeOverButton!.textContent = view.takeOverLabel || '';
    }

    /** Brief highlight when the user types into a locked terminal. */
    nudge(): void {
        if (!this.root) {
            return;
        }
        this.root.classList.remove('mcp-ai-nudge');
        void this.root.offsetWidth; // restart the animation
        this.root.classList.add('mcp-ai-nudge');
        if (this.nudgeTimer) {
            clearTimeout(this.nudgeTimer);
        }
        this.nudgeTimer = setTimeout(() => this.root?.classList.remove('mcp-ai-nudge'), 700);
    }

    destroy(): void {
        if (this.nudgeTimer) {
            clearTimeout(this.nudgeTimer);
            this.nudgeTimer = undefined;
        }
        this.root?.remove();
        this.root = this.frame = this.chip = this.text = undefined;
        this.stopButton = this.takeOverButton = undefined;
    }

    private ensure(): void {
        if (this.root && this.host.contains(this.root)) {
            return;
        }
        this.destroy();
        if (getComputedStyle(this.host).position === 'static') {
            this.host.style.position = 'relative';
        }
        const root = document.createElement('div');
        const frame = document.createElement('div');
        frame.className = 'mcp-ai-frame';
        const chip = document.createElement('div');
        chip.className = 'mcp-ai-chip';
        const dot = document.createElement('span');
        dot.className = 'mcp-ai-dot';
        const text = document.createElement('span');
        text.className = 'mcp-ai-text';
        const stop = this.button('mcp-ai-stop', () => this.actions.stop());
        const takeOver = this.button('mcp-ai-takeover', () => this.actions.takeOver());
        chip.append(dot, text, takeOver, stop);
        root.append(frame, chip);
        this.host.appendChild(root);
        this.root = root;
        this.frame = frame;
        this.chip = chip;
        this.text = text;
        this.stopButton = stop;
        this.takeOverButton = takeOver;
    }

    private button(className: string, onClick: () => void): HTMLButtonElement {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className;
        // Keep focus (and keystrokes) in the terminal.
        button.addEventListener('mousedown', event => event.preventDefault());
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            onClick();
        });
        return button;
    }
}
