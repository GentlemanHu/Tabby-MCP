import { Injectable } from '@angular/core';
import { BaseTabComponent, MenuItemOptions, TabContextMenuItemProvider } from 'tabby-core';
import { McpI18nService } from './i18n.service';
import { McpActivityService } from './mcpActivity.service';
import { McpTabStripService } from './tabStrip.service';
import { clientDisplayName } from '../utils/clientIdentity';
import { McpTabAccessService } from './tabAccess.service';

/**
 * "AI (MCP)" in the context menu of tab headers and terminals (Issue #22).
 * On the header of a split it applies to every pane, inside a terminal to that pane.
 */
@Injectable()
export class McpTabAccessMenuProvider extends TabContextMenuItemProvider {
    weight = 50;

    constructor(private access: McpTabAccessService, private activity: McpActivityService, private strip: McpTabStripService, private i18n: McpI18nService) {
        super();
    }

    async getItems(tab: BaseTabComponent): Promise<MenuItemOptions[]> {
        const terminals = this.access.terminalsOf(tab);
        if (!terminals.length) {
            return [];
        }
        const allowed = terminals.every(terminal => this.access.canAccess(terminal, null));
        const submenu: MenuItemOptions[] = [];
        const running = terminals.map(terminal => this.activity.runningIn(terminal)).filter(Boolean);
        const owner = this.strip.ownerOf(tab);
        for (const run of running) {
            submenu.push({ label: `${clientDisplayName(run!.client)} · ${run!.tool} · ${run!.time}`, enabled: false });
            if (run!.stop) {
                submenu.push({ label: this.i18n.t('mcp.access.menu.stop'), click: run!.stop });
            }
        }
        if (owner && !running.length) {
            submenu.push({ label: this.i18n.t('mcp.activity.openedTooltip', { client: clientDisplayName(owner) }), enabled: false });
        }
        if (owner && this.strip.isScattered(owner)) {
            submenu.push({
                label: this.i18n.t('mcp.tabs.gather', { client: clientDisplayName(owner) }),
                click: () => this.strip.gather(owner)
            });
        }
        if (submenu.length) {
            submenu.push({ type: 'separator' });
        }
        submenu.push({
            type: 'checkbox',
            label: this.i18n.t(terminals.length > 1 ? 'mcp.access.menu.panes' : 'mcp.access.menu.terminal'),
            checked: allowed,
            click: () => this.access.setTerminalAccess(terminals, !allowed)
        });

        const openedByAi = terminals.filter(terminal => this.activity.openedBy(terminal));
        if (allowed && this.access.separateClients && openedByAi.length) {
            const shared = openedByAi.every(terminal => this.access.isShared(terminal));
            submenu.push({
                type: 'checkbox',
                label: this.i18n.t('mcp.access.menu.share'),
                checked: shared,
                click: () => this.access.shareTerminals(openedByAi, !shared)
            });
        }

        const profile = terminals[0].profile;
        if (profile?.id && terminals.every(terminal => terminal.profile?.id === profile.id)) {
            const profileAllowed = this.access.isProfileAllowed(profile);
            submenu.push({
                type: 'checkbox',
                label: this.i18n.t('mcp.access.menu.profile', { name: profile.name || profile.id }),
                checked: profileAllowed,
                click: () => void this.access.setProfileAllowed({ id: profile.id, name: profile.name || profile.id }, !profileAllowed)
            });
        }
        return [{ label: 'AI (MCP)', submenu }];
    }
}
