import { Component, Input, OnDestroy, OnInit } from '@angular/core';
import { Subscription } from 'rxjs';
import { McpActivityService } from '../../services/mcpActivity.service';
import { McpTabAccessService } from '../../services/tabAccess.service';
import { ClientStyle, clientColor, clientDisplayName, clientHex, clientKind, clientTextColor, defaultClientName } from '../../utils/clientIdentity';
import { McpSettingsContext } from './settingsContext.service';
import { SECTION_STYLES } from './settingsStyles';

export const TAB_STYLES = ['ring', 'fill', 'line', 'number'] as const;

/** How AI clients look in the tab bar: style with a live sample, grouping, names and colors. */
@Component({
  selector: 'mcp-settings-tab-style',
  template: `
    <div class="sample tabs" [class.still]="ctx.mcp.activity.animate === false">
      <div class="tab"><span class="index">1</span><span class="name">zsh</span></div>
      <ng-container *ngFor="let group of sample">
        <span class="mcp-tab-group" *ngIf="ctx.mcp.activity.groupTabs" [style.--mcp-client]="color(group.client)" [style.--mcp-client-text]="textColor(group.client)">
          <span>{{ name(group.client) }}</span><span></span>
        </span>
        <div *ngFor="let tab of group.tabs" [class]="'tab mcp-tab mcp-style-' + ctx.mcp.activity.tabStyle"
             [class.active]="tab.active" [class.mcp-tab-busy]="tab.busy"
             [style.--mcp-client]="color(group.client)" [style.--mcp-client-text]="textColor(group.client)">
          <span class="index">{{ tab.index }}</span><span class="name">{{ tab.title }}</span>
        </div>
      </ng-container>
    </div>
    <div class="form-line">
      <div class="header"><div class="title">{{ t('mcp.look.style') }}</div></div>
      <div class="btn-group">
        <button type="button" class="btn btn-secondary" *ngFor="let style of styles" [class.active]="ctx.mcp.activity.tabStyle === style"
                (click)="setStyle(style)">{{ t(styleLabels[style]) }}</button>
      </div>
    </div>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.activity.groupTabs') }}</div>
        <div class="description">{{ t('mcp.activity.groupTabs.desc') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.activity.groupTabs" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <ng-container *ngIf="!compact">
      <div class="form-line">
        <div class="header"><div class="title">{{ t('mcp.look.animate') }}</div></div>
        <toggle [(ngModel)]="ctx.mcp.activity.animate" (ngModelChange)="ctx.save()"></toggle>
      </div>
      <h4 class="group-title">{{ t('mcp.look.clients') }}</h4>
      <div class="client" *ngFor="let client of clients">
        <input type="color" [ngModel]="hex(client)" (change)="change(client, { color: $any($event.target).value })" [attr.aria-label]="t('mcp.look.color')">
        <input class="form-control" [ngModel]="styleOf(client)?.name || ''" (change)="change(client, { name: $any($event.target).value.trim() })"
               [placeholder]="defaultName(client)" [attr.aria-label]="t('mcp.look.name')">
        <span class="muted">{{ client.name }}</span>
        <button type="button" class="btn btn-sm btn-link" *ngIf="styleOf(client)" (click)="reset(client)">{{ t('mcp.look.reset') }}</button>
      </div>
    </ng-container>
  `,
  styles: [SECTION_STYLES, `
    .sample {
      display: flex; align-items: stretch; height: 38px; margin: 0.5rem 0 0.75rem; padding: 0 6px; overflow: hidden;
      border: 1px solid rgba(128, 128, 128, 0.25); border-radius: 8px; background: var(--theme-bg-more-2, rgba(0, 0, 0, 0.25));
    }
    .tab { position: relative; display: flex; align-items: center; gap: 8px; flex: 1 1 0; min-width: 0; padding: 0 9px; }
    .tab .index { flex: none; width: 22px; border-radius: 10px; text-align: center; font-weight: bold; }
    .tab .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.6; }
    .tab.active .name { opacity: 1; }
    .btn-group .btn.active { background: var(--theme-primary, var(--bs-primary, #4a8af4)); color: #111; }
    .client { display: flex; align-items: center; gap: 0.75rem; padding: 0.35rem 0; }
    .client .form-control { flex: 0 0 14rem; width: 14rem; }
    .client .muted { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.85rem; }
    .client input[type=color] { flex: none; width: 2rem; height: 2rem; padding: 0; border: 0; border-radius: 6px; background: transparent; cursor: pointer; }
  `]
})
export class McpTabStyleComponent implements OnInit, OnDestroy {
  /** Only what the introduction shows */
  @Input() compact = false;
  readonly styles = TAB_STYLES;
  readonly styleLabels: Record<string, string> = {
    ring: 'mcp.look.style.ring',
    fill: 'mcp.look.style.fill',
    line: 'mcp.look.style.line',
    number: 'mcp.look.style.number'
  };
  readonly color = clientColor;
  readonly textColor = clientTextColor;
  readonly name = clientDisplayName;
  readonly hex = clientHex;
  readonly defaultName = defaultClientName;
  readonly sample = [
    { client: { name: 'claude-code' }, tabs: [{ index: 2, title: 'web', active: true }, { index: 3, title: 'tests', busy: true }] },
    { client: { name: 'openai-mcp (Codex)' }, tabs: [{ index: 4, title: 'api' }, { index: 5, title: 'db' }] }
  ] as Array<{ client: { name: string }; tabs: Array<{ index: number; title: string; active?: boolean; busy?: boolean }> }>;
  clients: Array<{ name: string }> = [];
  private subscription?: Subscription;

  constructor(public ctx: McpSettingsContext, private access: McpTabAccessService, private activity: McpActivityService) { }

  ngOnInit(): void {
    this.findClients();
    this.subscription = this.access.changed$.subscribe(() => this.findClients());
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }

  setStyle(style: string): void {
    this.ctx.mcp.activity.tabStyle = style;
    void this.ctx.save();
  }

  /** Connected programs, those that opened a terminal, and those the user changed. */
  private findClients(): void {
    const names = [
      ...this.sample.map(group => group.client.name),
      ...this.ctx.mcpService.getSessions().map(session => session.clientName || ''),
      ...this.access.openTerminals().map(terminal => this.activity.openedBy(terminal)?.name || ''),
      ...this.saved.map(style => style.kind)
    ];
    const byKind = new Map<string, { name: string }>();
    names.filter(Boolean).forEach(name => byKind.has(clientKind(name)) || byKind.set(clientKind(name), { name }));
    if (Array.from(byKind.keys()).join() !== this.clients.map(client => clientKind(client.name)).join()) {
      this.clients = Array.from(byKind.values());
    }
  }

  private get saved(): ClientStyle[] {
    return this.ctx.mcp.activity.clients || [];
  }

  styleOf(client: { name: string }): ClientStyle | undefined {
    return this.saved.find(style => style.kind === clientKind(client.name));
  }

  change(client: { name: string }, change: Partial<ClientStyle>): void {
    const style = { ...this.styleOf(client), ...change, kind: clientKind(client.name) };
    this.store(client, style.name || style.color ? style : undefined);
  }

  reset(client: { name: string }): void {
    this.store(client, undefined);
  }

  private store(client: { name: string }, style: ClientStyle | undefined): void {
    const others = this.saved.filter(saved => saved.kind !== clientKind(client.name)).map(saved => ({ ...saved }));
    this.ctx.mcp.activity.clients = style ? [...others, style] : others;
    void this.ctx.save();
  }
}
