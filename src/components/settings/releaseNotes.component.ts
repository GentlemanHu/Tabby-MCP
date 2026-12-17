import { Component, DoCheck, OnInit } from '@angular/core';
import changelogText from '../../../CHANGELOG.md';
import { PluginUpdateService } from '../../services/pluginUpdate.service';
import { ChangelogEntry, compareVersions, entriesBetween, parseChangelog, renderChangelogMarkdown } from '../../utils/changelog';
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
      <ng-container *ngIf="ctx.updateAvailable">
        <div class="group-head">
          <h4 class="group-title">{{ t('mcp.releases.upcoming', { version: ctx.latestVersion }) }}</h4>
          <button type="button" class="btn btn-sm btn-primary" (click)="ctx.installUpdate()" [disabled]="ctx.updateBusy">
            {{ ctx.updateBusy ? t('mcp.update.installing') : t('mcp.update.install') }}
          </button>
        </div>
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
        <h4 class="group-title">{{ t('mcp.releases.installed', { version: ctx.version }) }}</h4>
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
    .group-head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
    .group-head .group-title { margin-bottom: 0.5rem; }
    .group-head:first-child .group-title { margin-top: 0.5rem; }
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
  expanded = '';
  private requestedFor = '';

  constructor(public ctx: McpSettingsContext, private pluginUpdate: PluginUpdateService) { }

  ngOnInit(): void {
    const entries = parseChangelog(changelogText);
    const current = entries.find(entry => compareVersions(entry.version, this.ctx.version) === 0);
    this.installed = current && this.render(current);
    this.earlier = entries
      .filter(entry => compareVersions(entry.version, this.ctx.version) < 0)
      .slice(0, EARLIER_LIMIT)
      .map(entry => this.render(entry));
  }

  ngDoCheck(): void {
    // The update check finishes after this view is created; load notes once it reports a version.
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

  private async loadUpcoming(latest: string): Promise<void> {
    this.upcomingState = 'loading';
    try {
      const text = await this.pluginUpdate.fetchChangelog(latest);
      this.upcoming = entriesBetween(parseChangelog(text), this.ctx.version, latest).map(entry => this.render(entry));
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
