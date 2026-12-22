import { Injectable, Injector, NgZone } from '@angular/core';
import { AppService, ConfigService } from 'tabby-core';
import { SettingsTabComponent } from 'tabby-settings';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { McpGuideComponent } from '../components/guide.component';
import { McpI18nService } from './i18n.service';
import { McpLoggerService } from './mcpLogger.service';

/** Raise only when there is something new to choose, not with every release. */
const GUIDE_ID = '1.11';
const SEEN_KEY = 'tabby-mcp.guide';
const SHOW_DELAY_MS = 2500;

/**
 * Introduces new features once after an update: a small card that leaves the keyboard focus where it
 * is (Issue #7), and the guide itself when the user asks for it. Also reachable from the release notes.
 */
@Injectable({ providedIn: 'root' })
export class McpGuideService {
    private card?: HTMLElement;

    constructor(
        private app: AppService,
        private config: ConfigService,
        private injector: Injector,
        private i18n: McpI18nService,
        private logger: McpLoggerService,
        private zone: NgZone
    ) { }

    /** Called when Tabby is ready and its config is loaded. */
    start(): void {
        if (typeof document === 'undefined' || this.isSeen() || this.config.store?.mcp?.showGuide === false) {
            return;
        }
        setTimeout(() => this.isSeen() || this.showCard(), SHOW_DELAY_MS);
        // Answered in another window
        window.addEventListener('storage', event => event.key === SEEN_KEY && this.isSeen() && this.hideCard());
    }

    async open(): Promise<void> {
        this.markSeen();
        this.hideCard();
        const focused = document.activeElement as HTMLElement | null;
        const result = await this.zone.run(() => this.injector.get(NgbModal).open(McpGuideComponent, { size: 'lg' }).result).catch(() => undefined);
        if (result === 'settings') {
            this.openSettings();
        } else {
            focused?.focus?.();
        }
    }

    openSettings(): void {
        this.zone.run(() => {
            const open: any = this.app.tabs.find(tab => tab instanceof SettingsTabComponent);
            if (open) {
                open.activeTab = 'mcp';
                this.app.selectTab(open);
            } else {
                this.app.openNewTabRaw({ type: SettingsTabComponent, inputs: { activeTab: 'mcp' } } as any);
            }
        });
    }

    private isSeen(): boolean {
        try {
            return window.localStorage.getItem(SEEN_KEY) === GUIDE_ID;
        } catch {
            return true; // cannot remember the answer: better never than at every start
        }
    }

    private markSeen(): void {
        try {
            window.localStorage.setItem(SEEN_KEY, GUIDE_ID);
        } catch (error) {
            this.logger.debug('Could not remember that the guide was seen:', error);
        }
    }

    private showCard(): void {
        const card = document.createElement('div');
        card.className = 'mcp-guide-card';
        const title = document.createElement('strong');
        title.textContent = this.i18n.t('mcp.guide.card.title');
        const text = document.createElement('div');
        text.textContent = this.i18n.t('mcp.guide.card.text');
        const later = this.button('btn btn-secondary btn-sm', this.i18n.t('mcp.guide.card.dismiss'), () => {
            this.markSeen();
            this.hideCard();
        });
        const show = this.button('btn btn-primary btn-sm', this.i18n.t('mcp.guide.card.show'), () => void this.open());
        const actions = document.createElement('div');
        actions.className = 'actions';
        actions.append(later, show);
        card.append(title, text, actions);
        document.body.appendChild(card);
        this.card = card;
    }

    private hideCard(): void {
        this.card?.remove();
        this.card = undefined;
    }

    private button(className: string, label: string, onClick: () => void): HTMLButtonElement {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className;
        button.textContent = label;
        button.addEventListener('mousedown', event => event.preventDefault()); // typing goes on in the terminal
        button.addEventListener('click', onClick);
        return button;
    }
}
