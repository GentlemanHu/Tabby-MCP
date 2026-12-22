import { Component, OnDestroy } from '@angular/core';
import { Subscription } from 'rxjs';
import { SFTPToolCategory } from '../../tools/sftp';
import { McpSettingsContext } from './settingsContext.service';

/** Connection and SFTP transfer monitors, opened from the overview. */
@Component({
  selector: 'mcp-settings-monitors',
  template: `
    <div class="modal-overlay" *ngIf="showConnections" (click)="closeConnections()">
      <div class="monitor" (click)="$event.stopPropagation()">
        <div class="monitor-head">
          <h4>{{ t('mcp.monitor.activeConnections') }} <span class="muted">{{ sessions.length }}</span></h4>
          <button type="button" class="action-btn" (click)="closeConnections()" aria-label="Close">✕</button>
        </div>
        <div class="monitor-body">
          <table class="monitor-table">
            <thead>
              <tr>
                <th>{{ t('mcp.monitor.type') }}</th>
                <th>{{ t('mcp.monitor.sessionClient') }}</th>
                <th>{{ t('mcp.monitor.duration') }}</th>
                <th>{{ t('mcp.monitor.lastActivity') }}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let s of sessions">
                <td><span class="pill" [class.streamable]="s.type !== 'sse'">{{ s.type === 'modern' ? '2026-07-28' : s.type }}</span></td>
                <td>
                  <div class="mono" [title]="s.id">{{ s.id.slice(0, 8) }}…</div>
                  <div class="sub" *ngIf="s.clientName || s.userAgent" [title]="s.userAgent || ''">
                    {{ s.clientName ? s.clientLabel + (s.clientVersion ? ' ' + s.clientVersion : '') : s.userAgent }}
                    <span class="pill" *ngIf="s.revived">{{ t('mcp.monitor.resumed') }}</span>
                  </div>
                </td>
                <td>{{ formatDuration(now - s.startTime) }}</td>
                <td>
                  <div>{{ formatTime(s.lastActive) }} <span class="activity">{{ s.lastActivity }}</span></div>
                  <ul class="history" *ngIf="s.history?.length">
                    <li *ngFor="let h of s.history">{{ h }}</li>
                  </ul>
                </td>
                <td class="end"><button type="button" class="action-btn danger" (click)="closeSession(s.id)">{{ t('mcp.monitor.disconnect') }}</button></td>
              </tr>
              <tr *ngIf="sessions.length === 0">
                <td colspan="5" class="empty">{{ t('mcp.monitor.noConnections') }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="monitor-foot">
          <button type="button" class="btn btn-secondary btn-sm" (click)="refreshSessions()">{{ t('mcp.monitor.refresh') }}</button>
          <button type="button" class="btn btn-primary btn-sm" (click)="closeConnections()">{{ t('mcp.monitor.close') }}</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" *ngIf="showTransfers" (click)="closeTransfers()">
      <div class="monitor" (click)="$event.stopPropagation()">
        <div class="monitor-head">
          <h4>{{ t('mcp.monitor.sftpTransfers') }} <span class="muted">{{ transfers.length }}</span></h4>
          <button type="button" class="action-btn" (click)="closeTransfers()" aria-label="Close">✕</button>
        </div>
        <div class="monitor-body">
          <table class="monitor-table">
            <thead>
              <tr>
                <th></th>
                <th>{{ t('mcp.monitor.file') }}</th>
                <th>{{ t('mcp.monitor.connection') }}</th>
                <th>{{ t('mcp.monitor.progress') }}</th>
                <th>{{ t('mcp.monitor.status') }}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let tr of transfers">
                <td class="direction" [class.up]="tr.type === 'upload'">{{ tr.type === 'upload' ? '↑' : '↓' }}</td>
                <td>
                  <div class="mono" [title]="tr.remotePath">{{ fileName(tr.remotePath) }}</div>
                  <div class="sub">{{ tr.remotePath }}</div>
                </td>
                <td>{{ tr.connectionName }}</td>
                <td>
                  <div class="bar"><div class="bar-fill" [style.width.%]="tr.progress"></div><span>{{ tr.progress }}%</span></div>
                  <div class="sub">
                    <span *ngIf="tr.speed">{{ formatBytes(tr.speed) }}/s</span>
                    <span *ngIf="tr.bytesTransferred"> · {{ formatBytes(tr.bytesTransferred) }} / {{ formatBytes(tr.totalBytes) }}</span>
                  </div>
                </td>
                <td><span class="status" [ngClass]="tr.status">{{ tr.status }}</span></td>
                <td class="end">
                  <button type="button" class="action-btn danger" (click)="cancelTransfer(tr.id)" *ngIf="tr.status === 'pending' || tr.status === 'running'">{{ t('mcp.monitor.cancel') }}</button>
                </td>
              </tr>
              <tr *ngIf="transfers.length === 0">
                <td colspan="6" class="empty">{{ t('mcp.monitor.noTransfers') }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="monitor-foot">
          <button type="button" class="btn btn-secondary btn-sm" (click)="clearCompleted()">{{ t('mcp.monitor.clearHistory') }}</button>
          <button type="button" class="btn btn-secondary btn-sm" (click)="refreshTransfers()">{{ t('mcp.monitor.refresh') }}</button>
          <button type="button" class="btn btn-primary btn-sm" (click)="closeTransfers()">{{ t('mcp.monitor.close') }}</button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .modal-overlay {
      position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center;
      background: rgba(0, 0, 0, 0.55);
    }
    .monitor {
      display: flex; flex-direction: column; width: 900px; max-width: 95vw; height: 600px; max-height: 90vh;
      border-radius: 8px; border: 1px solid rgba(128, 128, 128, 0.3);
      background: var(--theme-bg-more-2, #1e1e1e); color: var(--body-fg, inherit);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
    }
    .monitor-head, .monitor-foot { display: flex; align-items: center; gap: 0.5rem; padding: 0.75rem 1rem; }
    .monitor-head { justify-content: space-between; border-bottom: 1px solid rgba(128, 128, 128, 0.2); }
    .monitor-head h4 { margin: 0; font-size: 1rem; }
    .monitor-foot { justify-content: flex-end; border-top: 1px solid rgba(128, 128, 128, 0.2); }
    .monitor-body { flex: 1; overflow-y: auto; }
    .monitor-table { width: 100%; border-collapse: collapse; font-size: 0.88em; }
    .monitor-table th {
      position: sticky; top: 0; text-align: left; padding: 0.6rem 1rem; font-weight: 600;
      background: var(--theme-bg-more-2, #1e1e1e); border-bottom: 1px solid rgba(128, 128, 128, 0.2);
    }
    .monitor-table td { padding: 0.5rem 1rem; border-bottom: 1px solid rgba(128, 128, 128, 0.1); vertical-align: top; }
    .monitor-table td.end { text-align: right; }
    .empty { text-align: center; padding: 3rem 1rem !important; opacity: 0.55; }
    .muted { opacity: 0.55; font-weight: normal; }
    .mono { font-family: var(--bs-font-monospace, monospace); }
    .sub { max-width: 22rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.8em; opacity: 0.55; }
    .activity { margin-left: 0.4rem; font-weight: 600; }
    .history { max-height: 90px; overflow-y: auto; margin: 0.25rem 0 0; padding-left: 1.1em; font-size: 0.85em; opacity: 0.65; }
    .pill { padding: 0.1em 0.5em; border-radius: 999px; font-size: 0.8em; background: rgba(23, 162, 184, 0.25); }
    .pill.streamable { background: rgba(40, 167, 69, 0.25); }
    .action-btn {
      padding: 2px 8px; border-radius: 4px; border: 1px solid rgba(128, 128, 128, 0.4);
      background: transparent; color: inherit; cursor: pointer;
    }
    .action-btn:hover { background: rgba(128, 128, 128, 0.15); }
    .action-btn.danger { color: #ff6b6b; border-color: rgba(255, 107, 107, 0.6); }
    .direction { font-size: 1.1em; font-weight: bold; color: #17a2b8; }
    .direction.up { color: #28a745; }
    .bar { position: relative; width: 120px; height: 16px; border-radius: 4px; overflow: hidden; background: rgba(128, 128, 128, 0.2); }
    .bar-fill { height: 100%; background: #28a745; transition: width 0.3s ease; }
    .bar span { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 0.75em; font-weight: 600; }
    .status { padding: 0.1em 0.5em; border-radius: 4px; font-size: 0.8em; font-weight: 600; background: rgba(128, 128, 128, 0.3); }
    .status.running { background: rgba(23, 162, 184, 0.35); }
    .status.completed { background: rgba(40, 167, 69, 0.35); }
    .status.failed { background: rgba(220, 53, 69, 0.4); }
    .status.cancelled { background: rgba(255, 193, 7, 0.35); }
  `]
})
export class McpMonitorDialogsComponent implements OnDestroy {
  showConnections = false;
  showTransfers = false;
  sessions: any[] = [];
  transfers: any[] = [];
  private transferSub?: Subscription;

  constructor(private ctx: McpSettingsContext, private sftpTools: SFTPToolCategory) { }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }

  get now(): number {
    return Date.now();
  }

  openConnections(): void {
    this.refreshSessions();
    this.showConnections = true;
  }

  closeConnections(): void {
    this.showConnections = false;
  }

  refreshSessions(): void {
    this.sessions = this.ctx.mcpService.getSessions();
  }

  async closeSession(sessionId: string): Promise<void> {
    const confirmed = await this.ctx.ask(this.t('mcp.monitor.disconnect'), 'MCP', this.t('mcp.monitor.disconnect.confirm'));
    if (confirmed) {
      await this.ctx.mcpService.closeSession(sessionId);
      this.refreshSessions();
    }
  }

  openTransfers(): void {
    this.refreshTransfers();
    this.transferSub?.unsubscribe();
    this.transferSub = this.sftpTools.transferTasks$.subscribe(tasks => { this.transfers = tasks; });
    this.showTransfers = true;
  }

  closeTransfers(): void {
    this.showTransfers = false;
    this.transferSub?.unsubscribe();
    this.transferSub = undefined;
  }

  refreshTransfers(): void {
    this.transfers = this.sftpTools.getTransfers();
  }

  cancelTransfer(transferId: string): void {
    this.sftpTools.cancelTransferById(transferId);
    this.refreshTransfers();
  }

  clearCompleted(): void {
    this.sftpTools.clearCompletedTransfers();
    this.refreshTransfers();
  }

  fileName(filePath: string): string {
    return filePath.split('/').pop() || filePath;
  }

  formatBytes(bytes: number): string {
    if (!bytes) {
      return '0 B';
    }
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${parseFloat((bytes / Math.pow(1024, i)).toFixed(1))} ${units[i]}`;
  }

  formatDuration(ms: number): string {
    const s = Math.floor(ms / 1000);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${s % 60}s`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  formatTime(ms: number): string {
    return new Date(ms).toLocaleTimeString();
  }

  ngOnDestroy(): void {
    this.transferSub?.unsubscribe();
  }
}
