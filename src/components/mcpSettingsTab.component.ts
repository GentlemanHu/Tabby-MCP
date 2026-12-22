import { Component, OnInit } from '@angular/core';
import { McpSettingsContext, SettingsSection } from './settings/settingsContext.service';

/**
 * Settings → MCP. A shell with a header, an update banner and one tab per
 * section; the sections live in ./settings and share McpSettingsContext.
 */
@Component({
  selector: 'mcp-settings-tab',
  providers: [McpSettingsContext],
  template: `
    <div class="mcp-settings">
      <div class="mcp-head">
        <div class="head-main">
          <h3>{{ t('mcp.settings.title') }}</h3>
          <span class="server-state" [class.on]="ctx.isRunning">
            <span class="dot"></span>
            {{ ctx.isRunning ? t('mcp.server.running') : t('mcp.server.stopped') }}
          </span>
        </div>
        <div class="head-links">
          <button type="button" class="icon-btn" (click)="ctx.openUrl('https://github.com/GentlemanHu/Tabby-MCP')" title="GitHub" aria-label="GitHub">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82A7.68 7.68 0 0 1 8 3.87c.67 0 1.35.09 1.98.26 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>
          </button>
          <button type="button" class="icon-btn" (click)="ctx.openUrl('https://www.npmjs.com/package/tabby-mcp-server')" title="npm" aria-label="npm">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M0 0v16h16V0zm13.2 13.2h-2.4V5.6H8v7.6H2.8V2.8h10.4z"/></svg>
          </button>
          <button type="button" class="icon-btn" (click)="ctx.openUrl('https://github.com/GentlemanHu/Tabby-MCP/issues')" [title]="t('mcp.about.issues')" [attr.aria-label]="t('mcp.about.issues')">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1.2a6.8 6.8 0 1 0 0 13.6A6.8 6.8 0 0 0 8 1.2zm0 2.1a1.15 1.15 0 1 1 0 2.3 1.15 1.15 0 0 1 0-2.3zM6.7 12.2V7.1h2.6v5.1H6.7z"/></svg>
          </button>
          <button type="button" class="icon-btn" (click)="ctx.openUrl('mailto:justfeelingme@gmail.com')" title="Email" aria-label="Email">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M1.2 2.4h13.6c.4 0 .8.3.8.8v9.6c0 .4-.4.8-.8.8H1.2c-.4 0-.8-.4-.8-.8V3.2c0-.5.4-.8.8-.8zm.6 1.5 6.2 4.3 6.2-4.3H1.8zm12.4 8.5V5.1L8 9.4 1.8 5.1v7.3h12.4z"/></svg>
          </button>
          <button type="button" class="version" (click)="go('releases')" [title]="t('mcp.nav.releases')">v{{ ctx.version }}</button>
        </div>
      </div>

      <div class="update-banner" *ngIf="ctx.updateAvailable">
        <span>{{ t('mcp.update.available', { version: ctx.latestVersion }) }}</span>
        <div class="banner-actions">
          <button type="button" class="btn btn-sm btn-link" (click)="go('releases')">{{ t('mcp.releases.whatsNew') }}</button>
          <button type="button" class="btn btn-sm btn-primary" (click)="ctx.installUpdate()" [disabled]="ctx.updateBusy">
            {{ ctx.updateBusy ? t('mcp.update.installing') : t('mcp.update.install') }}
          </button>
        </div>
      </div>
      <div class="text-danger update-error" *ngIf="ctx.updateError">{{ ctx.updateError }}</div>

      <ul ngbNav #nav="ngbNav" class="nav-tabs" [activeId]="ctx.section" (activeIdChange)="go($event)" [destroyOnHide]="false">
        <li ngbNavItem="overview">
          <a ngbNavLink>{{ t('mcp.nav.overview') }}</a>
          <ng-template ngbNavContent><mcp-settings-overview></mcp-settings-overview></ng-template>
        </li>
        <li ngbNavItem="connection">
          <a ngbNavLink>{{ t('mcp.nav.connection') }}</a>
          <ng-template ngbNavContent><mcp-settings-connection></mcp-settings-connection></ng-template>
        </li>
        <li ngbNavItem="approvals">
          <a ngbNavLink>{{ t('mcp.nav.approvals') }}</a>
          <ng-template ngbNavContent><mcp-settings-approvals></mcp-settings-approvals></ng-template>
        </li>
        <li ngbNavItem="appearance">
          <a ngbNavLink>{{ t('mcp.nav.appearance') }}</a>
          <ng-template ngbNavContent><mcp-settings-appearance></mcp-settings-appearance></ng-template>
        </li>
        <li ngbNavItem="execution">
          <a ngbNavLink>{{ t('mcp.nav.execution') }}</a>
          <ng-template ngbNavContent><mcp-settings-execution></mcp-settings-execution></ng-template>
        </li>
        <li ngbNavItem="sftp">
          <a ngbNavLink>SFTP</a>
          <ng-template ngbNavContent><mcp-settings-sftp></mcp-settings-sftp></ng-template>
        </li>
        <li ngbNavItem="advanced">
          <a ngbNavLink>{{ t('mcp.nav.advanced') }}</a>
          <ng-template ngbNavContent><mcp-settings-advanced></mcp-settings-advanced></ng-template>
        </li>
        <li ngbNavItem="releases">
          <a ngbNavLink>{{ t('mcp.nav.releases') }}<span class="nav-dot" *ngIf="ctx.updateAvailable"></span></a>
          <ng-template ngbNavContent><mcp-settings-releases></mcp-settings-releases></ng-template>
        </li>
      </ul>
      <div class="nav-body" [ngbNavOutlet]="nav"></div>

      <div class="save-toast" *ngIf="ctx.saveMessage" role="status">{{ ctx.saveMessage }}</div>
    </div>
  `,
  styles: [`
    .mcp-settings { position: relative; max-width: 54rem; padding-bottom: 2rem; }
    .mcp-head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-bottom: 1rem; }
    .head-main { display: flex; align-items: baseline; gap: 0.9rem; min-width: 0; }
    .head-main h3 { margin: 0; white-space: nowrap; }
    .server-state { display: inline-flex; align-items: center; gap: 0.4rem; font-size: 0.85rem; opacity: 0.75; white-space: nowrap; }
    .server-state .dot { width: 8px; height: 8px; border-radius: 50%; background: #dc3545; }
    .server-state.on .dot { background: #28a745; box-shadow: 0 0 0 3px rgba(40, 167, 69, 0.18); }
    .head-links { display: flex; align-items: center; gap: 0.25rem; }
    .icon-btn {
      width: 1.75rem; height: 1.75rem; padding: 0.3rem; border: 0; border-radius: 4px;
      background: transparent; color: inherit; opacity: 0.6; cursor: pointer;
    }
    .icon-btn svg { display: block; width: 100%; height: 100%; }
    .icon-btn:hover { opacity: 1; background: rgba(128, 128, 128, 0.15); }
    .version {
      margin-left: 0.35rem; padding: 0.15rem 0.55rem; border-radius: 999px;
      border: 1px solid rgba(128, 128, 128, 0.35); background: transparent; color: inherit;
      font-size: 0.8rem; cursor: pointer;
    }
    .version:hover { background: rgba(128, 128, 128, 0.15); }
    .update-banner {
      display: flex; align-items: center; justify-content: space-between; gap: 1rem;
      margin-bottom: 1rem; padding: 0.55rem 0.6rem 0.55rem 1rem; border-radius: 6px;
      background: rgba(40, 167, 69, 0.12); border: 1px solid rgba(40, 167, 69, 0.4);
    }
    .banner-actions { display: flex; align-items: center; gap: 0.25rem; }
    .update-error { margin: -0.5rem 0 1rem; font-size: 0.85rem; }
    .nav-tabs { flex-wrap: wrap; }
    .nav-dot { display: inline-block; width: 6px; height: 6px; margin-left: 0.35rem; border-radius: 50%; background: #28a745; vertical-align: middle; }
    .nav-body { padding-top: 0.5rem; }
    .save-toast {
      position: fixed; right: 1.5rem; bottom: 1.25rem; z-index: 1000;
      padding: 0.45rem 0.9rem; border-radius: 6px; font-size: 0.85rem;
      background: var(--theme-bg-more-2, rgba(30, 30, 30, 0.95)); color: inherit;
      border: 1px solid rgba(128, 128, 128, 0.3); box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
    }
  `]
})
export class McpSettingsTabComponent implements OnInit {
  constructor(public ctx: McpSettingsContext) { }

  ngOnInit(): void {
    this.ctx.init();
    void this.ctx.checkForUpdate();
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }

  go(section: SettingsSection): void {
    this.ctx.selectSection(section);
  }
}
