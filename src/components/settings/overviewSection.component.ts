import { Component } from '@angular/core';
import { McpSettingsContext } from './settingsContext.service';
import { SECTION_STYLES } from './settingsStyles';

@Component({
  selector: 'mcp-settings-overview',
  template: `
    <div class="server box">
      <div class="server-main">
        <div class="server-line">
          <span class="dot" [class.on]="ctx.isRunning"></span>
          <strong>{{ ctx.isRunning ? t('mcp.server.running') : t('mcp.server.stopped') }}</strong>
          <span class="muted mono">{{ ctx.mcpService.getBindAddress() }}:{{ ctx.mcp.port || 3001 }}</span>
        </div>
        <div class="muted small" *ngIf="ctx.isRunning">{{ t('mcp.server.connections', { count: ctx.mcpService.getActiveConnections() }) }}</div>
      </div>
      <div class="row-actions">
        <button type="button" class="btn" [class.btn-primary]="!ctx.isRunning" [class.btn-secondary]="ctx.isRunning" (click)="toggleServer()" [disabled]="busy">
          {{ ctx.isRunning ? t('mcp.server.stop') : t('mcp.server.start') }}
        </button>
        <button type="button" class="btn btn-secondary" (click)="restart()" *ngIf="ctx.isRunning" [disabled]="busy">{{ t('mcp.server.restart') }}</button>
      </div>
    </div>

    <h4 class="group-title">{{ t('mcp.connectionInfo.title') }}</h4>
    <div class="endpoint" *ngFor="let e of endpoints()">
      <span class="endpoint-label">{{ e.label }}</span>
      <code class="endpoint-url">{{ e.url }}</code>
      <button type="button" class="btn btn-sm btn-link" (click)="ctx.copyText(e.url)">{{ t('mcp.common.copy') }}</button>
    </div>
    <div class="callout" *ngIf="needsKey()">
      {{ t('mcp.overview.needsKey') }}
      <button type="button" class="btn btn-sm btn-link p-0" (click)="ctx.selectSection('connection')">{{ t('mcp.auth.title') }} →</button>
    </div>
    <div class="client-config">
      <div class="config-head">
        <span class="muted small">{{ t('mcp.connectionInfo.addToClient') }}</span>
        <button type="button" class="btn btn-sm btn-outline-primary" (click)="ctx.copyText(ctx.getConfigExample())">{{ t('mcp.connectionInfo.copyConfig') }}</button>
      </div>
      <pre class="mono">{{ ctx.getConfigExample() }}</pre>
    </div>

    <h4 class="group-title">{{ t('mcp.overview.activity') }}</h4>
    <div class="row-actions">
      <button type="button" class="btn btn-secondary" (click)="monitor.openConnections()">
        {{ t('mcp.monitor.connections') }}
        <span class="count">{{ ctx.mcpService.getActiveConnections() }}</span>
      </button>
      <button type="button" class="btn btn-secondary" (click)="monitor.openTransfers()">{{ t('mcp.monitor.transfers') }}</button>
    </div>
    <mcp-settings-monitors #monitor></mcp-settings-monitors>
  `,
  styles: [SECTION_STYLES, `
    .server { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-top: 0.5rem; }
    .server-line { display: flex; align-items: center; gap: 0.6rem; }
    .server .dot { width: 10px; height: 10px; border-radius: 50%; background: #dc3545; flex: 0 0 auto; }
    .server .dot.on { background: #28a745; box-shadow: 0 0 0 4px rgba(40, 167, 69, 0.18); }
    .server-main .small { margin: 0.2rem 0 0 1.6rem; }
    .small { font-size: 0.85rem; }
    .endpoint { display: flex; align-items: center; gap: 0.75rem; padding: 0.35rem 0; }
    .endpoint-label { flex: 0 0 9rem; opacity: 0.7; }
    .endpoint-url { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .client-config { margin-top: 0.75rem; }
    .config-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.4rem; }
    .client-config pre {
      margin: 0; padding: 0.75rem; border-radius: 6px; font-size: 0.82em;
      background: rgba(0, 0, 0, 0.25); overflow-x: auto;
    }
    .count {
      display: inline-block; min-width: 1.4em; margin-left: 0.35rem; padding: 0 0.35em;
      border-radius: 999px; background: rgba(128, 128, 128, 0.3); font-size: 0.8em;
    }
  `]
})
export class McpOverviewSectionComponent {
  busy = false;

  constructor(public ctx: McpSettingsContext) { }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }

  endpoints(): { label: string; url: string }[] {
    return [
      { label: this.t('mcp.connectionInfo.streamable'), url: this.ctx.getMcpUrl() },
      { label: this.t('mcp.connectionInfo.legacySse'), url: this.ctx.getSseUrl() },
      { label: this.t('mcp.connectionInfo.healthCheck'), url: this.ctx.getHealthUrl() }
    ];
  }

  needsKey(): boolean {
    return this.ctx.isAuthenticationRequired()
      && !this.ctx.mcpService.listApiKeys().some(key => !key.revokedAt);
  }

  async toggleServer(): Promise<void> {
    this.busy = true;
    try {
      if (this.ctx.isRunning) {
        await this.ctx.mcpService.stopServer();
      } else {
        await this.ctx.mcpService.startServer(this.ctx.mcp.port);
      }
    } finally {
      this.busy = false;
    }
  }

  async restart(): Promise<void> {
    this.busy = true;
    try {
      await this.ctx.mcpService.restartServer();
    } finally {
      this.busy = false;
    }
  }
}
