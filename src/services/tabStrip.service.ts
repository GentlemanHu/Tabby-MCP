import { Injectable, Injector, NgZone } from '@angular/core';
import { AppService, ConfigService, MenuItemOptions, PlatformService } from 'tabby-core';
import { ActivityClient, McpActivityService } from './mcpActivity.service';
import { McpI18nService } from './i18n.service';
import { McpTabAccessService } from './tabAccess.service';
import {
    clientColor, clientDisplayName, clientGroupKey, clientInitial, clientTextColor, useClientStyles
} from '../utils/clientIdentity';

interface Run {
    key: string;
    client: ActivityClient;
    /** Index of the first tab */
    start: number;
    length: number;
}

const HEADER_CLASSES = ['mcp-tab', 'mcp-tab-used', 'mcp-tab-busy', 'mcp-tab-blocked', 'mcp-tab-collapsed'];
const STYLES = ['ring', 'fill', 'line', 'number'];
/** Narrower tabs than this show initials as group titles, to leave more room for the tabs. */
const TIGHT_TAB_WIDTH = 58;

/**
 * Marks AI terminals in Tabby's tab bar (Issue #22): the tab number takes the color of the client that
 * opened the tab, and neighbouring tabs of one client get a group title that folds them.
 * Works on the rendered headers only; the user's own tab colors, icons and names stay untouched.
 * Styles: styles.scss (.mcp-tab*).
 */
@Injectable({ providedIn: 'root' })
export class McpTabStripService {
    private collapsed = new Set<string>();
    private labels = new Map<string, HTMLElement>();
    private host?: HTMLElement;
    private observer?: MutationObserver;
    private resize?: ResizeObserver;
    private timer?: ReturnType<typeof setTimeout>;
    private dragging = false;
    private started = false;

    constructor(
        private app: AppService,
        private config: ConfigService,
        private activity: McpActivityService,
        private access: McpTabAccessService,
        private i18n: McpI18nService,
        private injector: Injector,
        private zone: NgZone
    ) { }

    start(): void {
        if (this.started || typeof document === 'undefined') {
            return;
        }
        this.started = true;
        useClientStyles(() => this.config.store?.mcp?.activity?.clients);
        this.zone.runOutsideAngular(() => {
            this.activity.changed$.subscribe(() => this.schedule());
            this.access.changed$.subscribe(() => this.schedule());
            this.app.activeTabChange$.subscribe(() => this.schedule());
            this.app.tabDragActive$?.subscribe(tab => {
                // Folded tabs would throw off the drop position
                this.dragging = !!tab;
                this.render();
            });
        });
    }

    private get settings(): { show: boolean; group: boolean; style: string; animate: boolean } {
        const activity = this.config.store?.mcp?.activity || {};
        const show = activity.showIndicators !== false;
        return {
            show,
            group: show && activity.groupTabs !== false,
            style: STYLES.includes(activity.tabStyle) ? activity.tabStyle : 'ring',
            animate: activity.animate !== false
        };
    }

    /** The client a tab belongs to: the one that opened its (first) terminal. */
    ownerOf(tab: any): ActivityClient | undefined {
        return this.access.terminalsOf(tab).map(terminal => this.activity.openedBy(terminal)).find(Boolean);
    }

    // ---------- order ----------

    /** Put a newly opened tab behind the other tabs of its client. */
    placeNew(tab: any): void {
        const owner = this.ownerOf(tab);
        if (!owner || !this.settings.group) {
            return;
        }
        const key = clientGroupKey(owner);
        const last = this.app.tabs.reduce((found, other, index) => other !== tab && this.keyOf(other) === key ? index : found, -1);
        const current = this.app.tabs.indexOf(tab);
        if (last >= 0 && current > last + 1) {
            this.move(tab, last + 1);
        }
        this.collapsed.delete(key);
    }

    /** Bring all tabs of a client together, at the position of the first one. */
    gather(client: ActivityClient): void {
        const key = clientGroupKey(client);
        const tabs = this.app.tabs.filter(tab => this.keyOf(tab) === key);
        const first = this.app.tabs.indexOf(tabs[0]);
        tabs.forEach((tab, offset) => this.move(tab, first + offset));
    }

    isScattered(client: ActivityClient): boolean {
        const key = clientGroupKey(client);
        return this.runs().filter(run => run.key === key).length > 1;
    }

    private keyOf(tab: any): string | undefined {
        const owner = this.ownerOf(tab);
        return owner && clientGroupKey(owner);
    }

    private move(tab: any, index: number): void {
        const app = this.app as any;
        const current = app.tabs.indexOf(tab);
        if (current < 0 || current === index) {
            return;
        }
        if (typeof app.moveTabToIndex === 'function') {
            app.moveTabToIndex(tab, index); // keeps pinned tabs in front
        } else {
            app.tabs.splice(current, 1);
            app.tabs.splice(index, 0, tab);
            app.emitTabsChanged?.();
        }
    }

    /** Neighbouring tabs of the same client. */
    private runs(): Run[] {
        const runs: Run[] = [];
        this.app.tabs.forEach((tab, index) => {
            const client = this.ownerOf(tab);
            const key = client && clientGroupKey(client);
            const previous = runs[runs.length - 1];
            if (client && key) {
                if (previous?.key === key && previous.start + previous.length === index) {
                    previous.length++;
                } else {
                    runs.push({ key, client, start: index, length: 1 });
                }
            }
        });
        return runs;
    }

    // ---------- drawing ----------

    /** Coalesced; a timer rather than an animation frame, which hidden windows do not get. */
    private schedule(delay = 40): void {
        if (this.timer) {
            return;
        }
        this.zone.runOutsideAngular(() => {
            this.timer = setTimeout(() => {
                this.timer = undefined;
                this.render();
            }, delay);
        });
    }

    private attach(): HTMLElement | undefined {
        if (this.host?.isConnected) {
            return this.host;
        }
        this.observer?.disconnect();
        this.host = document.querySelector<HTMLElement>('app-root .tab-bar .tabs') || undefined;
        if (this.host) {
            // Tabby adds and removes headers a little after its list of tabs changes
            this.observer = new MutationObserver(records => {
                const own = (node: Node) => node instanceof HTMLElement && node.classList.contains('mcp-tab-group');
                if (records.some(record => [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(node => !own(node)))) {
                    this.schedule();
                }
            });
            this.observer.observe(this.host, { childList: true });
            this.resize?.disconnect();
            if (typeof ResizeObserver !== 'undefined') {
                this.resize = new ResizeObserver(() => this.schedule());
                this.resize.observe(this.host);
            }
        }
        return this.host;
    }

    private render(): void {
        const host = this.attach();
        if (!host) {
            return;
        }
        const headers = Array.from(host.children).filter(child => child.tagName === 'TAB-HEADER') as HTMLElement[];
        if (headers.length !== this.app.tabs.length) {
            return; // a header is still being added or animated out; the observer calls again
        }
        const { show, group, style, animate } = this.settings;
        document.body.classList.toggle('mcp-no-motion', !animate);
        this.app.tabs.forEach((tab, index) => this.decorate(headers[index], tab, show, style));

        const runs = group ? this.runs().filter(run => run.length > 1) : [];
        const tight = this.isTight(host, runs);
        host.classList.toggle('mcp-tabs-tight', tight);
        const used = new Set<string>();
        for (const run of runs) {
            // A client can have several runs after the user moved tabs
            const id = `${run.key}/${runs.filter(other => other.key === run.key).indexOf(run)}`;
            used.add(id);
            const folded = this.collapsed.has(run.key) && !this.dragging;
            const tabs = this.app.tabs.slice(run.start, run.start + run.length);
            let hidden = 0;
            tabs.forEach((tab, offset) => {
                // The tab being looked at stays visible
                const hide = folded && tab !== this.app.activeTab;
                hidden += hide ? 1 : 0;
                headers[run.start + offset].classList.toggle('mcp-tab-collapsed', hide);
            });
            this.drawLabel(host, headers[run.start], id, run, tabs, folded, hidden, tight);
        }
        for (const [id, label] of this.labels) {
            if (!used.has(id)) {
                label.remove();
                this.labels.delete(id);
            }
        }
    }

    /** Estimated from the full titles, so that switching to initials does not switch back at once. */
    private isTight(host: HTMLElement, runs: Run[]): boolean {
        if (!runs.length || host.parentElement?.parentElement?.matches('.tabs-on-left, .tabs-on-right')) {
            return false;
        }
        const titles = runs.reduce((sum, run) => sum + 26 + clientDisplayName(run.client).length * 7, 0);
        const hidden = runs.reduce((sum, run) => sum + (this.collapsed.has(run.key) ? run.length : 0), 0);
        return (host.clientWidth - titles) / Math.max(1, this.app.tabs.length - hidden) < TIGHT_TAB_WIDTH;
    }

    private decorate(header: HTMLElement, tab: any, show: boolean, style: string): void {
        const terminals = show ? this.access.terminalsOf(tab) : [];
        const owner = show ? this.ownerOf(tab) : undefined;
        const user = terminals.map(terminal => this.activity.userOf(terminal)).find(Boolean);
        const busy = terminals.some(terminal => this.activity.isBusy(terminal));
        const client = owner ?? user;
        const state: Record<string, boolean> = {
            'mcp-tab': !!owner,
            // A terminal of the user that an AI client works in: outlined instead of filled
            'mcp-tab-used': !owner && !!user,
            'mcp-tab-busy': busy,
            'mcp-tab-blocked': terminals.some(terminal => this.activity.isBlocked(terminal)),
            'mcp-tab-collapsed': false
        };
        HEADER_CLASSES.forEach(name => header.classList.toggle(name, state[name]));
        STYLES.forEach(name => header.classList.toggle(`mcp-style-${name}`, !!client && name === style));
        this.paint(header, client);
    }

    private paint(element: HTMLElement, client: ActivityClient | undefined): void {
        if (client) {
            element.style.setProperty('--mcp-client', clientColor(client));
            element.style.setProperty('--mcp-client-text', clientTextColor(client));
        } else {
            element.style.removeProperty('--mcp-client');
            element.style.removeProperty('--mcp-client-text');
        }
    }

    private drawLabel(
        host: HTMLElement, first: HTMLElement, id: string, run: Run, tabs: any[], folded: boolean, hidden: number, tight: boolean
    ): void {
        let label = this.labels.get(id);
        if (!label) {
            label = document.createElement('button');
            label.setAttribute('type', 'button');
            label.append(document.createElement('span'), document.createElement('span'));
            label.addEventListener('mousedown', event => event.preventDefault()); // keep the terminal focused
            this.labels.set(id, label);
        }
        const busy = tabs.some(tab => this.access.terminalsOf(tab).some(terminal => this.activity.isBusy(terminal)));
        label.className = `mcp-tab-group${folded ? ' folded' : ''}${busy ? ' busy' : ''}`;
        this.paint(label, run.client);
        const [name, count] = Array.from(label.children) as HTMLElement[];
        name.textContent = tight ? clientInitial(run.client) : clientDisplayName(run.client);
        count.textContent = hidden ? String(hidden) : '';
        label.title = clientDisplayName(run.client) + ' · ' + this.i18n.t(folded ? 'mcp.tabs.unfold' : 'mcp.tabs.fold', { count: run.length });
        label.setAttribute('aria-expanded', String(!folded));
        label.onclick = event => {
            event.stopPropagation();
            if (this.collapsed.has(run.key)) {
                this.collapsed.delete(run.key);
            } else {
                this.collapsed.add(run.key);
            }
            this.render();
        };
        label.oncontextmenu = event => {
            event.preventDefault();
            event.stopPropagation();
            this.zone.run(() => this.injector.get(PlatformService).popupContextMenu(this.groupMenu(run.client, tabs), event));
        };
        if (label.nextElementSibling !== first) {
            host.insertBefore(label, first);
        }
    }

    private groupMenu(client: ActivityClient, tabs: any[]): MenuItemOptions[] {
        const items: MenuItemOptions[] = [];
        if (this.isScattered(client)) {
            items.push({ label: this.i18n.t('mcp.tabs.gather', { client: clientDisplayName(client) }), click: () => this.gather(client) });
        }
        const terminals = tabs.reduce((all: any[], tab) => all.concat(this.access.terminalsOf(tab)), []);
        if (this.access.separateClients) {
            const shared = terminals.every(terminal => this.access.isShared(terminal));
            items.push({
                type: 'checkbox',
                label: this.i18n.t('mcp.access.menu.share'),
                checked: shared,
                click: () => this.access.shareTerminals(terminals, !shared)
            });
        }
        items.push({
            label: this.i18n.t('mcp.tabs.closeGroup', { count: tabs.length }),
            // Tabby asks for connected or busy ones, as when the user closes them one by one
            click: async () => {
                for (const tab of tabs) {
                    if (this.app.tabs.includes(tab)) {
                        await this.app.closeTab(tab, true);
                    }
                }
            }
        });
        return items;
    }
}
