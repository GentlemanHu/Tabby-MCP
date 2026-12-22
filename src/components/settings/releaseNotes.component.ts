import { Component, DoCheck, OnInit } from '@angular/core';
import changelogText from '../../../CHANGELOG.md';
import readmeCnText from '../../../README_CN.md';
import { McpGuideService } from '../../services/guide.service';
import { PluginUpdateService } from '../../services/pluginUpdate.service';
import {
  ChangelogEntry, compareVersions, entriesBetween, mergeLocalized, parseChangelog, parseReadmeChangelog, renderChangelogMarkdown
} from '../../utils/changelog';
import { McpSettingsContext } from './settingsContext.service';
import { SECTION_STYLES } from './settingsStyles';

interface RenderedEntry {
  version: string;
  date: string;
  html: string;
}

const RELEASES_URL = 'https://github.com/GentlemanHu/Tabby-MCP/releases';
const EARLIER_LIMIT = 10;

@Component({
  selector: 'mcp-settings-releases',
  template: `
    <div (click)="onClick($event)">
      <h4 class="group-title">{{ t('mcp.releases.version') }}</h4>
      <div class="form-line">
        <div class="header">
          <div class="title">v{{ ctx.version }}</div>
          <div class="description" [ngSwitch]="ctx.updateCheck">
            <span *ngSwitchCase="'checking'">{{ t('mcp.releases.checking') }}</span>
            <span *ngSwitchCase="'latest'">{{ t('mcp.releases.upToDate') }}</span>
            <span *ngSwitchCase="'available'">{{ t('mcp.update.available', { version: ctx.latestVersion }) }}</span>
            <span *ngSwitchCase="'failed'">{{ t('mcp.releases.checkFailed') }}</span>
          </div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-primary" *ngIf="ctx.updateAvailable" (click)="ctx.installUpdate()" [disabled]="ctx.updateBusy">
            {{ ctx.updateBusy ? t('mcp.update.installing') : t('mcp.update.install') }}
          </button>
          <button type="button" class="btn btn-secondary" (click)="checkNow()" [disabled]="ctx.updateCheck === 'checking'">{{ t('mcp.releases.check') }}</button>
        </div>
      </div>
      <div class="form-line">
        <div class="header">
          <div class="title">{{ t('mcp.releases.switch') }}</div>
          <div class="description">{{ t('mcp.releases.switch.desc') }}</div>
        </div>
        <div class="row-actions switch">
          <select class="form-control" [(ngModel)]="selectedVersion" [disabled]="!versions.length">
            <option *ngIf="!versions.length" value="">{{ versionsState === 'failed' ? t('mcp.releases.checkFailed') : t('mcp.releases.loadingVersions') }}</option>
            <option *ngFor="let version of versions" [value]="version">
              v{{ version }}{{ version === latestTag ? ' · latest' : '' }}{{ version === ctx.version ? ' · ' + t('mcp.releases.current') : '' }}
            </option>
          </select>
          <button type="button" class="btn btn-secondary" (click)="ctx.installVersion(selectedVersion)"
                  [disabled]="!selectedVersion || selectedVersion === ctx.version || ctx.updateBusy">{{ t('mcp.releases.installVersion') }}</button>
        </div>
      </div>

      <div class="form-line">
        <div class="header">
          <div class="title">{{ t('mcp.guide.setting') }}</div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-secondary" (click)="guide.open()">{{ t('mcp.guide.open') }}</button>
          <toggle [(ngModel)]="ctx.mcp.showGuide" (ngModelChange)="ctx.save()"></toggle>
        </div>
      </div>

      <ng-container *ngIf="ctx.updateAvailable">
        <h4 class="group-title">{{ t('mcp.releases.upcoming', { version: ctx.latestVersion }) }}</h4>
        <div class="muted" *ngIf="upcomingState === 'loading'">{{ t('mcp.releases.loading') }}</div>
        <div class="muted" *ngIf="upcomingState === 'failed'">
          {{ t('mcp.releases.unavailable') }}
          <button type="button" class="btn btn-sm btn-link p-0" (click)="ctx.openUrl(releaseUrl(ctx.latestVersion))">GitHub →</button>
        </div>
        <div class="entry box" *ngFor="let entry of upcoming">
          <div class="entry-head"><strong>v{{ entry.version }}</strong><span class="muted">{{ entry.date }}</span></div>
          <div class="notes" [innerHTML]="entry.html"></div>
        </div>
      </ng-container>

      <div class="group-head">
        <h4 class="group-title">{{ t('mcp.releases.installed') }}</h4>
        <button type="button" class="btn btn-sm btn-link" (click)="ctx.openUrl(releasesUrl)">{{ t('mcp.releases.all') }} →</button>
      </div>
      <div class="entry box" *ngIf="installed">
        <div class="entry-head"><strong>v{{ installed.version }}</strong><span class="muted">{{ installed.date }}</span></div>
        <div class="notes" [innerHTML]="installed.html"></div>
      </div>
      <div class="muted" *ngIf="!installed">{{ t('mcp.releases.noEntry') }}</div>

      <h4 class="group-title" *ngIf="earlier.length">{{ t('mcp.releases.earlier') }}</h4>
      <div class="earlier" *ngFor="let entry of earlier">
        <button type="button" class="earlier-head" (click)="toggle(entry.version)" [attr.aria-expanded]="expanded === entry.version">
          <span class="chevron" [class.open]="expanded === entry.version">›</span>
          <strong>v{{ entry.version }}</strong>
          <span class="muted">{{ entry.date }}</span>
        </button>
        <div class="notes earlier-notes" *ngIf="expanded === entry.version" [innerHTML]="entry.html"></div>
      </div>
    </div>
  `,
  styles: [SECTION_STYLES, `
    .switch { flex-wrap: nowrap; flex: 0 0 auto; }
    .switch select.form-control { width: 12rem; }
    .group-head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
    .group-head .group-title { margin-bottom: 0.5rem; }
    .entry { margin-bottom: 0.75rem; }
    .entry-head { display: flex; align-items: baseline; gap: 0.6rem; margin-bottom: 0.25rem; }
    .earlier { border-bottom: 1px solid rgba(128, 128, 128, 0.15); }
    .earlier-head {
      display: flex; align-items: baseline; gap: 0.6rem; width: 100%; padding: 0.55rem 0;
      border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer;
    }
    .chevron { display: inline-block; width: 0.8rem; transition: transform 0.15s ease; opacity: 0.6; }
    .chevron.open { transform: rotate(90deg); }
    .earlier-notes { padding: 0 0 0.75rem 1.4rem; }
    .notes { font-size: 0.9rem; line-height: 1.5; }
    .notes ::ng-deep h5 { margin: 0.85rem 0 0.3rem; font-size: 0.9rem; font-weight: 600; }
    .notes ::ng-deep p { margin: 0.35rem 0; }
    .notes ::ng-deep ul { margin: 0.2rem 0; padding-left: 1.2rem; }
    .notes ::ng-deep li { margin: 0.15rem 0; }
    .notes ::ng-deep blockquote {
      margin: 0.5rem 0; padding: 0.4rem 0.75rem; border-left: 3px solid rgba(255, 193, 7, 0.6);
      background: rgba(255, 193, 7, 0.06);
    }
    .notes ::ng-deep code { font-size: 0.85em; }
  `]
})
export class McpReleaseNotesComponent implements OnInit, DoCheck {
  readonly releasesUrl = RELEASES_URL;
  installed?: RenderedEntry;
  earlier: RenderedEntry[] = [];
  upcoming: RenderedEntry[] = [];
  upcomingState: 'idle' | 'loading' | 'loaded' | 'failed' = 'idle';
  versions: string[] = [];
  latestTag = '';
  selectedVersion = '';
  versionsState: 'idle' | 'loading' | 'loaded' | 'failed' = 'idle';
  expanded = '';
  private requestedFor = '';
  private renderedLocale = '';

  constructor(public ctx: McpSettingsContext, public guide: McpGuideService, private pluginUpdate: PluginUpdateService) { }

  ngOnInit(): void {
    this.renderLocal();
    void this.loadVersions();
  }

  ngDoCheck(): void {
    // Re-render when Tabby's language changes; load update notes once the check reports a version.
    if (this.renderedLocale !== this.ctx.locale) {
      this.renderLocal();
      this.requestedFor = '';
    }
    if (this.ctx.updateAvailable && this.ctx.latestVersion && this.requestedFor !== this.ctx.latestVersion) {
      this.requestedFor = this.ctx.latestVersion;
      void this.loadUpcoming(this.ctx.latestVersion);
    }
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }

  releaseUrl(version: string): string {
    return `${RELEASES_URL}/tag/v${version}`;
  }

  toggle(version: string): void {
    this.expanded = this.expanded === version ? '' : version;
  }

  async checkNow(): Promise<void> {
    await this.ctx.checkForUpdate();
    this.versionsState = 'idle';
    await this.loadVersions();
  }

  async loadVersions(): Promise<void> {
    if (this.versionsState === 'loading' || this.versionsState === 'loaded') {
      return;
    }
    this.versionsState = 'loading';
    try {
      const { versions, latest } = await this.pluginUpdate.listVersions();
      this.versions = versions;
      this.latestTag = latest;
      if (!this.selectedVersion || !versions.includes(this.selectedVersion)) {
        this.selectedVersion = versions.includes(this.ctx.version) ? this.ctx.version : (latest || versions[0] || '');
      }
      this.versionsState = 'loaded';
    } catch {
      this.versionsState = 'failed';
    }
  }

  /** Links in rendered notes open in the system browser, never inside Tabby. */
  onClick(event: MouseEvent): void {
    const anchor = (event.target as HTMLElement | null)?.closest?.('a');
    if (!anchor) {
      return;
    }
    event.preventDefault();
    const href = anchor.getAttribute('href') || '';
    if (/^https?:\/\//.test(href)) {
      this.ctx.openUrl(href);
    }
  }

  private get chinese(): boolean {
    return /^zh/i.test(this.ctx.locale || '');
  }

  /** CHANGELOG.md, with the Chinese notes from README_CN.md when Tabby runs in Chinese. */
  private localize(english: ChangelogEntry[], readmeCn?: string): ChangelogEntry[] {
    return this.chinese ? mergeLocalized(english, parseReadmeChangelog(readmeCn || '')) : english;
  }

  private renderLocal(): void {
    this.renderedLocale = this.ctx.locale;
    const entries = this.localize(parseChangelog(changelogText), readmeCnText);
    const current = entries.find(entry => compareVersions(entry.version, this.ctx.version) === 0);
    this.installed = current && this.render(current);
    this.earlier = entries
      .filter(entry => compareVersions(entry.version, this.ctx.version) < 0)
      .slice(0, EARLIER_LIMIT)
      .map(entry => this.render(entry));
  }

  private async loadUpcoming(latest: string): Promise<void> {
    this.upcomingState = 'loading';
    try {
      const english = parseChangelog(await this.pluginUpdate.fetchChangelog(latest));
      const readmeCn = this.chinese
        ? await this.pluginUpdate.fetchChangelog(latest, 'README_CN.md').catch(() => '')
        : '';
      this.upcoming = entriesBetween(this.localize(english, readmeCn), this.ctx.version, latest).map(entry => this.render(entry));
      this.upcomingState = this.upcoming.length ? 'loaded' : 'failed';
    } catch {
      this.upcoming = [];
      this.upcomingState = 'failed';
    }
  }

  private render(entry: ChangelogEntry): RenderedEntry {
    return { version: entry.version, date: entry.date, html: renderChangelogMarkdown(entry.body) };
  }
}
