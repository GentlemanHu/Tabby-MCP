import { NgModule, NgZone, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import TabbyCoreModule, {
    AppService,
    ConfigProvider,
    ConfigService,
    TabContextMenuItemProvider
} from 'tabby-core';
import { SettingsTabProvider } from 'tabby-settings';
import { NgbModule } from '@ng-bootstrap/ng-bootstrap';
import { Subscription, merge } from 'rxjs';

// Services
import { McpService } from './services/mcpService';
import { McpLoggerService } from './services/mcpLogger.service';
import { McpConfigProvider } from './services/mcpConfigProvider';
import { DialogService } from './services/dialog.service';
import { McpTabAccessService } from './services/tabAccess.service';
import { McpTabStripService } from './services/tabStrip.service';
import { McpTabAccessMenuProvider } from './services/tabAccessMenu';

// Tools
import { TerminalToolCategory } from './tools/terminal';
import { TabManagementToolCategory } from './tools/tabManagement';
import { SFTPToolCategory } from './tools/sftp';

// Settings
import { McpSettingsTabProvider } from './settings';
import { McpSettingsTabComponent } from './components/mcpSettingsTab.component';
import { McpOverviewSectionComponent } from './components/settings/overviewSection.component';
import { McpMonitorDialogsComponent } from './components/settings/monitorDialogs.component';
import { McpConnectionSectionComponent } from './components/settings/connectionSection.component';
import { McpApprovalsSectionComponent } from './components/settings/approvalsSection.component';
import { McpGuideComponent } from './components/guide.component';
import { McpGuideService } from './services/guide.service';
import { McpAppearanceSectionComponent } from './components/settings/appearanceSection.component';
import { McpTabStyleComponent } from './components/settings/tabStyle.component';
import { McpTabAccessSettingsComponent } from './components/settings/tabAccess.component';
import { McpExecutionSectionComponent } from './components/settings/executionSection.component';
import { McpSftpSectionComponent } from './components/settings/sftpSection.component';
import { McpAdvancedSectionComponent } from './components/settings/advancedSection.component';
import { McpReleaseNotesComponent } from './components/settings/releaseNotes.component';

// Styles
import './styles.scss';

/**
 * MCP Module - Main Angular module for the Tabby MCP plugin
 * 
 * Features:
 * - Complete terminal control (exec, buffer, abort)
 * - Tab management (create, close, duplicate, move, select)
 * - Profile management (list, open, quick connect SSH)
 * - Pair programming mode with command confirmation
 * - Comprehensive logging
 */
@NgModule({
    imports: [
        CommonModule,
        FormsModule,
        TabbyCoreModule,
        NgbModule
    ],
    providers: [
        McpService,
        McpLoggerService,
        DialogService,
        TerminalToolCategory,
        TabManagementToolCategory,
        SFTPToolCategory,
        { provide: SettingsTabProvider, useClass: McpSettingsTabProvider, multi: true },
        { provide: ConfigProvider, useClass: McpConfigProvider, multi: true },
        { provide: TabContextMenuItemProvider, useClass: McpTabAccessMenuProvider, multi: true }
    ],
    declarations: [
        McpSettingsTabComponent,
        McpOverviewSectionComponent,
        McpMonitorDialogsComponent,
        McpConnectionSectionComponent,
        McpApprovalsSectionComponent,
        McpTabAccessSettingsComponent,
        McpAppearanceSectionComponent,
        McpTabStyleComponent,
        McpGuideComponent,
        McpExecutionSectionComponent,
        McpSftpSectionComponent,
        McpAdvancedSectionComponent,
        McpReleaseNotesComponent
    ]
})
export default class McpModule implements OnDestroy {
    private initialized = false;
    private appReadySubscription?: Subscription;
    private uiSubscription?: Subscription;
    private shutdownInProgress = false;

    constructor(
        private app: AppService,
        private config: ConfigService,
        private mcpService: McpService,
        private logger: McpLoggerService,
        private terminalTools: TerminalToolCategory,
        private tabManagementTools: TabManagementToolCategory,
        private sftpTools: SFTPToolCategory,
        tabAccess: McpTabAccessService,
        tabStrip: McpTabStripService,
        private zone: NgZone,
        private guide: McpGuideService
    ) {
        this.logger.info('MCP Module loading...');
        tabAccess.start(
            sessionId => this.mcpService.isClientConnected(sessionId),
            client => this.mcpService.rememberClient(client)
        );
        tabStrip.start();
        this.refreshUiAfterTools();

        // Register all tool categories with MCP service
        this.mcpService.registerToolCategory(this.terminalTools);
        this.mcpService.registerToolCategory(this.tabManagementTools);

        // Register SFTP tools if available (tabby-ssh installed)
        if (this.sftpTools.isAvailable()) {
            this.mcpService.registerToolCategory(this.sftpTools);
            this.logger.info('SFTP tools registered');
        }

        // Initialize server after app is ready
        this.appReadySubscription = this.app.ready$.subscribe(() => {
            this.config.ready$.toPromise().then(() => {
                this.initializeOnBoot();
                this.guide.start();
            });
        });

        if (typeof window !== 'undefined') {
            window.addEventListener('beforeunload', this.handleBeforeUnload);
            window.addEventListener('unload', this.handleBeforeUnload);
        }
    }

    /**
     * Tool calls arrive from Node's HTTP server, outside Angular: without this a tab opened, selected or
     * closed by an AI client appears only when something else makes Tabby redraw, and a new terminal
     * does not start until then.
     */
    private refreshUiAfterTools(): void {
        this.uiSubscription = merge(this.app.tabsChanged$, this.app.tabOpened$, this.app.activeTabChange$).subscribe(() => {
            if (!NgZone.isInAngularZone()) {
                // Once the current step has finished, e.g. the new tab has its profile and title
                this.zone.run(() => setTimeout(() => undefined));
            }
        });
    }

    /**
     * Initialize MCP server on application boot
     */
    private async initializeOnBoot(): Promise<void> {
        if (this.initialized) return;
        this.initialized = true;

        try {
            const mcpConfig = this.config.store.mcp;

            if (!mcpConfig) {
                this.logger.warn('MCP config not found, using defaults');
                return;
            }

            const startOnBoot = mcpConfig.startOnBoot !== false;

            if (startOnBoot) {
                this.logger.info('Starting MCP server on boot...');
                await this.mcpService.startServer(mcpConfig.port);
                this.logger.info(`MCP server started on port ${mcpConfig.port}`);
            } else {
                this.logger.info('MCP server auto-start disabled');
            }
        } catch (error) {
            this.logger.error('Failed to start MCP server on boot:', error);
        }
    }

    ngOnDestroy(): void {
        this.appReadySubscription?.unsubscribe();
        this.uiSubscription?.unsubscribe();

        if (typeof window !== 'undefined') {
            window.removeEventListener('beforeunload', this.handleBeforeUnload);
            window.removeEventListener('unload', this.handleBeforeUnload);
        }

        this.shutdownServer('module destroy');
    }

    private handleBeforeUnload = (): void => {
        this.shutdownServer('window unload');
    };

    private shutdownServer(reason: string): void {
        if (this.shutdownInProgress) {
            return;
        }

        this.shutdownInProgress = true;
        this.logger.info(`Stopping MCP server due to ${reason}...`);

        this.mcpService.stopServerSync(reason);
    }
}

// Re-export types and services
export * from './services/mcpService';
export * from './services/mcpLogger.service';
export * from './services/mcpConfigProvider';
export * from './services/dialog.service';
export * from './tools/terminal';
export * from './tools/tabManagement';
export * from './tools/sftp';
export * from './types/types';
