import { Component, OnDestroy, OnInit } from '@angular/core';
import { Subscription } from 'rxjs';
import { AppService, ProfilesService } from 'tabby-core';
import { McpTabAccessService } from '../../services/tabAccess.service';
import { clientColor, clientDisplayName, clientTextColor } from '../../utils/clientIdentity';
import { AccessRule, compileMatch, describeSubject, groupChain } from '../../utils/accessRules';
import { McpSettingsContext } from './settingsContext.service';
import { SECTION_STYLES } from './settingsStyles';

/** Which terminals AI clients may use: overall mode, open terminals, rules. */
@Component({
  selector: 'mcp-settings-tab-access',
  template: `
    <h4 class="group-title">{{ t('mcp.access.title') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.access.mode') }}</div>
        <div class="description" *ngIf="access.mode === 'allowed'">{{ t('mcp.access.mode.allowed.desc') }}</div>
      </div>
      <select class="form-control" [(ngModel)]="ctx.mcp.tabAccess.mode" (ngModelChange)="ctx.save()">
        <option value="all">{{ t('mcp.access.mode.all') }}</option>
        <option value="allowed">{{ t('mcp.access.mode.allowed') }}</option>
      </select>
    </div>

    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.access.separate') }}</div>
        <div class="description">{{ t('mcp.access.separate.desc') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.tabAccess.separateClients" (ngModelChange)="ctx.save()"></toggle>
    </div>

    <div class="list box" *ngIf="terminals.length">
      <div class="entry" *ngFor="let terminal of terminals">
        <span class="muted number">{{ tabNumber(terminal) }}</span>
        <span class="name">{{ titleOf(terminal) }}</span>
        <span class="tag" *ngIf="access.openerOf(terminal) as opener" [style.background]="colorOf(opener)" [style.color]="textColorOf(opener)">{{ displayName(opener) }}</span>
        <span class="muted profile" *ngIf="terminal.profile?.name !== titleOf(terminal)">{{ terminal.profile?.name }}</span>
        <toggle [ngModel]="access.canAccess(terminal, null)" (ngModelChange)="setTerminal(terminal, $event)"></toggle>
      </div>
    </div>

    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.access.rules') }}</div>
        <div class="description">{{ t('mcp.access.rules.desc') }}</div>
      </div>
      <select class="form-control" [ngModel]="picked" (ngModelChange)="addRule($event)">
        <option value="">{{ t('mcp.access.rules.add') }}</option>
        <option value="match">{{ t('mcp.access.rules.addMatch') }}</option>
        <optgroup *ngIf="availableGroups().length" [label]="t('mcp.access.kind.group')">
          <option *ngFor="let group of availableGroups()" [value]="'group:' + group.id">{{ group.name }}</option>
        </optgroup>
        <optgroup *ngIf="availableProfiles().length" [label]="t('mcp.access.kind.profile')">
          <option *ngFor="let profile of availableProfiles()" [value]="'profile:' + profile.id">{{ profile.name }}</option>
        </optgroup>
      </select>
    </div>
    <div class="list box" *ngIf="rules.length">
      <div class="entry" *ngFor="let rule of rules; let i = index">
        <input *ngIf="rule.kind === 'match'" class="form-control pattern" [(ngModel)]="rule.value" (change)="saveRules()"
          [placeholder]="t('mcp.access.match.placeholder')" [title]="t('mcp.access.match.placeholder')">
        <span *ngIf="rule.kind !== 'match'" class="name">{{ nameOf(rule) }}</span>
        <span class="muted profile" *ngIf="rule.kind === 'group'">{{ t('mcp.access.kind.group') }}</span>
        <span class="problem profile" *ngIf="problemOf(rule)" [title]="problemOf(rule)">{{ problemOf(rule) }}</span>
        <span class="muted profile" *ngIf="rule.kind === 'match' && rule.value && !problemOf(rule)" [title]="matchedNames(rule).join('\n')">
          {{ t('mcp.access.match.count', { count: matchedNames(rule).length }) }}
        </span>
        <select class="form-control rule-access" [(ngModel)]="rule.access" (ngModelChange)="saveRules()">
          <option value="allow">{{ t('mcp.access.allow') }}</option>
          <option value="block">{{ t('mcp.access.block') }}</option>
        </select>
        <button type="button" class="btn btn-sm btn-link text-danger" (click)="removeRule(i)">{{ t('mcp.exec.remove') }}</button>
      </div>
    </div>
  `,
  styles: [SECTION_STYLES, `
    .group-title:first-child { margin-top: 1.75rem; }
    .list { padding: 0.35rem 1rem; margin-bottom: 0.75rem; }
    .entry { display: flex; align-items: center; gap: 0.75rem; min-height: 40px; padding: 0.35rem 0; }
    .entry .number { flex: 0 0 1.25rem; font-size: 0.85rem; }
    .entry + .entry { border-top: 1px solid rgba(128, 128, 128, 0.15); }
    .entry .tag { flex: 0 0 auto; border: 0; color: #111; font-weight: 600; }
    .entry .name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .entry .profile { flex: 0 1 12rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.85rem; }
    .entry .pattern { flex: 1 1 auto; width: auto; min-width: 0; }
    .entry .problem { color: var(--bs-warning, #e0a800); }
    .entry .rule-access { flex: 0 0 8rem; width: 8rem; }
  `]
})
export class McpTabAccessSettingsComponent implements OnInit, OnDestroy {
  terminals: any[] = [];
  picked = '';
  /** Edited here, saved through the access service */
  rules: AccessRule[] = [];
  private known = '';
  private profiles: any[] = [];
  private subscription?: Subscription;

  constructor(public ctx: McpSettingsContext, public access: McpTabAccessService, private profilesService: ProfilesService, private app: AppService) { }

  async ngOnInit(): Promise<void> {
    this.sync();
    this.subscription = this.access.changed$.subscribe(() => this.sync());
    this.profiles = (await this.profilesService.getProfiles())
      .filter((profile: any) => profile.id && !profile.isTemplate && profile.type !== 'split-layout');
  }

  private sync(): void {
    this.terminals = this.access.openTerminals();
    // Reload only when changed elsewhere (context menu), so rows being edited are kept.
    const saved = JSON.stringify(this.access.rules);
    if (saved !== this.known) {
      this.known = saved;
      this.rules = this.access.rules.map(rule => ({ ...rule, value: String(rule.value ?? '') }));
    }
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }

  titleOf(terminal: any): string {
    // Renaming a tab names the split around it
    return terminal.customTitle || this.app.getParentTab(terminal)?.customTitle || terminal.title || terminal.profile?.name || '';
  }

  readonly colorOf = clientColor;
  readonly textColorOf = clientTextColor;
  readonly displayName = clientDisplayName;

  /** Position in Tabby's tab bar; panes of a split share it. */
  tabNumber(terminal: any): number {
    return this.app.tabs.indexOf(this.app.getParentTab(terminal) ?? terminal) + 1;
  }

  availableProfiles(): any[] {
    return this.profiles.filter(profile => !this.rules.some(rule => rule.kind === 'profile' && rule.value === profile.id));
  }

  /** Groups with their path, also names used by imported profiles that have no group entry. */
  availableGroups(): Array<{ id: string; name: string }> {
    const ids = new Set<string>(this.groups.map((group: any) => group.id));
    this.profiles.forEach(profile => profile.group && ids.add(profile.group));
    return Array.from(ids)
      .filter(id => !this.rules.some(rule => rule.kind === 'group' && rule.value === id))
      .map(id => ({ id, name: this.groupName(id) }));
  }

  private get groups(): any[] {
    return this.ctx.config.store.groups || [];
  }

  private groupName(id: string): string {
    return groupChain(id, this.groups).map(group => group.name || group.id).reverse().join(' / ');
  }

  nameOf(rule: AccessRule): string {
    const known = rule.kind === 'group'
      ? this.groups.some(group => group.id === rule.value) && this.groupName(rule.value)
      : this.profiles.find(profile => profile.id === rule.value)?.name;
    return known || rule.name || rule.value;
  }

  problemOf(rule: AccessRule): string {
    return rule.kind === 'match' && compileMatch(rule.value).error || '';
  }

  /** Saved profiles a pattern matches, so that it can be checked before relying on it. */
  matchedNames(rule: AccessRule): string[] {
    const { test } = compileMatch(rule.value);
    return test ? this.profiles.filter(profile => test(describeSubject([profile], this.groups))).map(profile => profile.name) : [];
  }

  setTerminal(terminal: any, allowed: boolean): void {
    this.access.setTerminalAccess([terminal], allowed);
  }

  async saveRules(): Promise<void> {
    this.rules.forEach(rule => { rule.value = rule.value.trim(); });
    const rules = this.rules.filter(rule => rule.value);
    this.known = JSON.stringify(rules);
    await this.access.setRules(rules);
    this.ctx.flash(this.t('mcp.common.saved'));
  }

  removeRule(index: number): void {
    this.rules.splice(index, 1);
    void this.saveRules();
  }

  addRule(choice: string): void {
    this.picked = choice;
    const access = this.access.mode === 'all' ? 'block' : 'allow';
    if (choice === 'match') {
      this.rules.push({ kind: 'match', value: '', access });
    } else if (choice) {
      const kind = choice.startsWith('group:') ? 'group' : 'profile';
      const value = choice.slice(kind.length + 1);
      this.rules.push({ kind, value, name: this.nameOf({ kind, value, access }), access });
      void this.saveRules();
    }
    // Back to the placeholder once the select has taken the picked value.
    setTimeout(() => { this.picked = ''; });
  }
}
