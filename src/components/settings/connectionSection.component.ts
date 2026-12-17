import { Component, OnInit } from '@angular/core';
import { McpApiKey } from '../../types/types';
import { McpSettingsContext } from './settingsContext.service';
import { SECTION_STYLES } from './settingsStyles';

@Component({
  selector: 'mcp-settings-connection',
  template: `
    <h4 class="group-title">{{ t('mcp.group.server') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.config.port') }}</div>
      </div>
      <input type="number" class="form-control" [(ngModel)]="ctx.mcp.port" placeholder="3001" min="1024" max="65535" (change)="ctx.save()">
    </div>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.config.bindAddress') }}</div>
        <div class="description">{{ t('mcp.config.bindAddress.desc') }}</div>
      </div>
      <select class="form-control" [ngModel]="bindChoice()" (ngModelChange)="setBindChoice($event)">
        <option value="127.0.0.1">127.0.0.1</option>
        <option value="0.0.0.0">0.0.0.0</option>
        <option value="custom">{{ t('mcp.config.bindAddress.custom') }}</option>
      </select>
    </div>
    <div class="form-line sub" *ngIf="customBind">
      <div class="header">
        <div class="title">{{ t('mcp.config.bindAddress.ip') }}</div>
      </div>
      <input type="text" class="form-control mono" [(ngModel)]="ctx.mcp.bindAddress" placeholder="192.168.1.10" (change)="ctx.save()">
    </div>
    <div class="callout" *ngIf="ctx.isWideBind()">{{ t('mcp.config.bindAddress.warn') }}</div>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.config.allowedHostnames') }}</div>
        <div class="description">{{ t('mcp.config.allowedHostnames.desc') }}</div>
      </div>
      <input type="text" class="form-control mono" [(ngModel)]="allowedHostnamesText" placeholder="tabby.example.com" (change)="saveAllowedHostnames()">
    </div>
    <div class="callout" *ngIf="ctx.mcp.allowedHostnames?.length && !ctx.isAuthenticationRequired()">{{ t('mcp.config.allowedHostnames.warn') }}</div>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.config.startOnBoot') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.startOnBoot" (ngModelChange)="ctx.save()"></toggle>
    </div>

    <h4 class="group-title">{{ t('mcp.auth.title') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.auth.require') }}</div>
        <div class="description" *ngIf="ctx.isWideBind()">{{ t('mcp.auth.forced') }}</div>
      </div>
      <span class="tag" *ngIf="ctx.isWideBind()">{{ t('mcp.auth.required') }}</span>
      <toggle *ngIf="!ctx.isWideBind()" [(ngModel)]="ctx.mcp.authentication.enabled" (ngModelChange)="ctx.save()"></toggle>
    </div>

    <div class="new-key callout info" *ngIf="newSecret">
      <strong>{{ t('mcp.auth.created') }}</strong>
      <code class="secret mono">{{ newSecret }}</code>
      <div class="row-actions">
        <button type="button" class="btn btn-sm btn-primary" (click)="ctx.copyText(newSecret)">{{ t('mcp.auth.copyKey') }}</button>
        <button type="button" class="btn btn-sm btn-outline-primary" (click)="ctx.copyText(ctx.getConfigExample(newSecret))">{{ t('mcp.auth.copyConfig') }}</button>
        <button type="button" class="btn btn-sm btn-secondary" (click)="newSecret = ''">{{ t('mcp.auth.saved') }}</button>
      </div>
      <div class="muted hint">{{ t('mcp.auth.oneTimeHint') }}</div>
    </div>

    <div class="keys">
      <div class="key" *ngFor="let key of keys">
        <code class="mono">{{ key.keyPrefix }}…</code>
        <span class="key-name">{{ key.name }}</span>
        <span class="muted key-meta">{{ formatDate(key.createdAt) }}<ng-container *ngIf="key.lastUsedAt"> · {{ t('mcp.auth.lastUsed', { time: formatDate(key.lastUsedAt) }) }}</ng-container></span>
        <button type="button" class="btn btn-sm btn-outline-danger" (click)="revoke(key)">{{ t('mcp.auth.revoke') }}</button>
      </div>
      <div class="muted empty" *ngIf="!keys.length">{{ t('mcp.auth.noKeys') }}</div>
    </div>
    <form class="create-key" (ngSubmit)="createKey()">
      <input class="form-control" name="keyName" [(ngModel)]="newKeyName" [placeholder]="t('mcp.auth.keyName')">
      <button class="btn btn-primary" type="submit">{{ t('mcp.auth.create') }}</button>
    </form>
  `,
  styles: [SECTION_STYLES, `
    .new-key { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.5rem; }
    .secret { display: block; padding: 0.4rem 0.6rem; border-radius: 4px; background: rgba(0, 0, 0, 0.25); word-break: break-all; user-select: all; }
    .hint { font-size: 12px; }
    .keys { margin: 0.5rem 0; }
    .key { display: flex; align-items: center; gap: 0.75rem; padding: 0.45rem 0; border-bottom: 1px solid rgba(128, 128, 128, 0.15); }
    .key-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .key-meta { font-size: 12px; white-space: nowrap; }
    .empty { padding: 0.4rem 0; font-size: 13px; }
    .create-key { display: flex; align-items: center; gap: 0.5rem; max-width: 28rem; }
  `]
})
export class McpConnectionSectionComponent implements OnInit {
  allowedHostnamesText = '';
  customBind = false;
  newKeyName = '';
  newSecret = '';
  keys: McpApiKey[] = [];

  constructor(public ctx: McpSettingsContext) { }

  ngOnInit(): void {
    this.allowedHostnamesText = (this.ctx.mcp.allowedHostnames || []).join(', ');
    this.customBind = !['127.0.0.1', '0.0.0.0'].includes(this.ctx.mcpService.getBindAddress());
    this.refreshKeys();
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }

  bindChoice(): string {
    return this.customBind ? 'custom' : this.ctx.mcpService.getBindAddress();
  }

  setBindChoice(choice: string): void {
    this.customBind = choice === 'custom';
    if (!this.customBind) {
      this.ctx.mcp.bindAddress = choice;
      void this.ctx.save();
    }
  }

  saveAllowedHostnames(): void {
    const hostnames = (this.allowedHostnamesText || '')
      .split(/[,\s]+/)
      .map(entry => entry.trim())
      .filter(entry => entry.length > 0);
    this.ctx.mcp.allowedHostnames = hostnames;
    this.allowedHostnamesText = hostnames.join(', ');
    void this.ctx.save();
  }

  async createKey(): Promise<void> {
    this.newSecret = await this.ctx.mcpService.createApiKey(this.newKeyName);
    this.newKeyName = '';
    this.refreshKeys();
  }

  async revoke(key: McpApiKey): Promise<void> {
    const confirmed = await this.ctx.ask(this.t('mcp.auth.revoke'), key.name || key.keyPrefix, this.t('mcp.auth.revokeConfirm'));
    if (!confirmed) {
      return;
    }
    await this.ctx.mcpService.revokeApiKey(key.id);
    this.refreshKeys();
  }

  formatDate(value?: string): string {
    if (!value) {
      return '';
    }
    const date = new Date(value);
    return isNaN(date.getTime()) ? value : date.toLocaleString();
  }

  private refreshKeys(): void {
    this.keys = this.ctx.mcpService.listApiKeys().filter(key => !key.revokedAt);
  }
}
