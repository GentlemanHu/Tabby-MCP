import { Component } from '@angular/core';
import { HostAppService, HostWindowService, Platform } from 'tabby-core';
import { McpLoggerService } from '../../services/mcpLogger.service';
import { McpSettingsContext } from './settingsContext.service';
import { SECTION_STYLES } from './settingsStyles';

@Component({
  selector: 'mcp-settings-advanced',
  template: `
    <h4 class="group-title">{{ t('mcp.group.clientSessions') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.sessions.idleMinutes') }}</div>
        <div class="description">{{ t('mcp.sessions.idleMinutes.desc') }}</div>
      </div>
      <div class="unit-input">
        <input type="number" class="form-control" [(ngModel)]="ctx.mcp.sessionIdleMinutes" min="0" max="1440" step="1" (change)="ctx.save()">
        <span class="unit">{{ t('mcp.common.min') }}</span>
      </div>
    </div>

    <h4 class="group-title">{{ t('mcp.sessionTracking.title') }}</h4>
    <div class="form-line" *ngFor="let item of trackingItems">
      <div class="header">
        <div class="title">{{ t(item.label) }}</div>
        <div class="description" *ngIf="item.desc">{{ t(item.desc) }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.sessionTracking[item.key]" (ngModelChange)="ctx.save()"></toggle>
    </div>

    <h4 class="group-title">{{ t('mcp.timing.title') }}</h4>
    <div class="form-line" *ngFor="let item of timingItems">
      <div class="header">
        <div class="title">{{ t(item.label) }}</div>
        <div class="description">{{ t(item.label + '.desc') }}</div>
      </div>
      <div class="unit-input">
        <input type="number" class="form-control" [(ngModel)]="ctx.mcp.timing[item.key]" [placeholder]="item.placeholder"
               [min]="item.min" [max]="item.max" (change)="ctx.save()">
        <span class="unit">{{ item.unit }}</span>
      </div>
    </div>

    <h4 class="group-title">{{ t('mcp.logging.title') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.logging.enable') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.enableLogging" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <div [class.is-off]="!ctx.mcp.enableLogging">
      <div class="form-line sub">
        <div class="header">
          <div class="title">{{ t('mcp.logging.level') }}</div>
        </div>
        <select class="form-control" [(ngModel)]="ctx.mcp.logLevel" (ngModelChange)="ctx.save()">
          <option value="debug">{{ t('mcp.logging.level.debug') }}</option>
          <option value="info">{{ t('mcp.logging.level.info') }}</option>
          <option value="warn">{{ t('mcp.logging.level.warn') }}</option>
          <option value="error">{{ t('mcp.logging.level.error') }}</option>
        </select>
      </div>
    </div>
    <div class="row-actions logs-actions">
      <button type="button" class="btn btn-sm btn-secondary" (click)="viewLogs()">{{ t('mcp.logging.viewLogs') }}</button>
      <button type="button" class="btn btn-sm btn-outline-secondary" (click)="exportLogs()">{{ t('mcp.logging.exportJson') }}</button>
      <button type="button" class="btn btn-sm btn-outline-secondary" (click)="clearLogs()">{{ t('mcp.logging.clearLogs') }}</button>
      <span class="muted status" *ngIf="logStatus">{{ logStatus }}</span>
    </div>
    <pre class="log-panel mono" *ngIf="showLogs">{{ logText }}</pre>
  `,
  styles: [SECTION_STYLES, `
    .logs-actions { margin-top: 0.75rem; }
    .status { font-size: 0.85em; }
    .log-panel {
      max-height: 300px; overflow: auto; margin: 0.75rem 0 0; padding: 0.75rem; border-radius: 6px;
      background: rgba(0, 0, 0, 0.3); font-size: 0.8em; white-space: pre-wrap;
    }
  `]
})
export class McpAdvancedSectionComponent {
  showLogs = false;
  logText = '';
  logStatus = '';

  readonly trackingItems = [
    { key: 'useStableIds', label: 'mcp.sessionTracking.stableIds', desc: 'mcp.sessionTracking.stableIds.desc' },
    { key: 'includeProfileInfo', label: 'mcp.sessionTracking.profileInfo', desc: '' },
    { key: 'includePid', label: 'mcp.sessionTracking.pid', desc: '' },
    { key: 'includeCwd', label: 'mcp.sessionTracking.cwd', desc: '' }
  ];

  readonly timingItems = [
    { key: 'pollInterval', label: 'mcp.timing.pollInterval', placeholder: '100', min: 50, max: 1000, unit: 'ms' },
    { key: 'initialDelay', label: 'mcp.timing.initialDelay', placeholder: '0', min: 0, max: 5000, unit: 'ms' },
    { key: 'sessionStableChecks', label: 'mcp.timing.sessionStableChecks', placeholder: '5', min: 1, max: 20, unit: '×' },
    { key: 'sessionPollInterval', label: 'mcp.timing.sessionPollInterval', placeholder: '200', min: 100, max: 2000, unit: 'ms' }
  ];

  constructor(
    public ctx: McpSettingsContext,
    private logger: McpLoggerService,
    private hostApp: HostAppService,
    private hostWindow: HostWindowService
  ) { }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }

  viewLogs(): void {
    const entries = this.logger.getLogs();
    this.logText = entries.length
      ? entries.map(entry => {
          const time = entry.timestamp instanceof Date ? entry.timestamp.toISOString() : String(entry.timestamp);
          const context = entry.context !== undefined ? ' ' + JSON.stringify(entry.context) : '';
          return `${time} [${entry.level.toUpperCase()}] ${entry.message}${context}`;
        }).join('\n')
      : this.t('mcp.logging.empty');
    this.showLogs = true;
    console.log('MCP Logs:', this.logger.exportLogs());

    const canOpenConsole = this.hostApp.platform !== Platform.Web;
    if (canOpenConsole) {
      try {
        this.hostWindow.openDevTools();
      } catch {
        // The inline panel still shows the logs.
      }
    }
    this.logStatus = this.t(canOpenConsole ? 'mcp.logging.consoleOpened' : 'mcp.logging.shownHere');
  }

  exportLogs(): void {
    const blob = new Blob([this.logger.exportLogs()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mcp-logs-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    this.logger.info('Logs exported to JSON file');
  }

  clearLogs(): void {
    this.logger.clearLogs();
    if (this.showLogs) {
      this.logText = this.t('mcp.logging.empty');
    }
  }
}
