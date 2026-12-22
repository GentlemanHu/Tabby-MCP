import { Component, OnInit } from '@angular/core';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import { McpSettingsContext } from './settings/settingsContext.service';
import { SECTION_STYLES } from './settings/settingsStyles';

/** What is new, with the settings that matter right there. Every change applies at once. */
@Component({
  selector: 'mcp-guide',
  providers: [McpSettingsContext],
  template: `
    <div class="modal-body guide">
      <div [ngSwitch]="page">
        <ng-container *ngSwitchCase="0">
          <h3>{{ t('mcp.guide.tabs.title') }}</h3>
          <p>{{ t('mcp.guide.tabs.text') }}</p>
          <mcp-settings-tab-style [compact]="true"></mcp-settings-tab-style>
        </ng-container>
        <ng-container *ngSwitchCase="1">
          <h3>{{ t('mcp.guide.access.title') }}</h3>
          <p>{{ t('mcp.guide.access.text') }}</p>
          <div class="form-line">
            <div class="header"><div class="title">{{ t('mcp.access.mode') }}</div></div>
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
        </ng-container>
        <ng-container *ngSwitchCase="2">
          <h3>{{ t('mcp.guide.ask.title') }}</h3>
          <p>{{ t('mcp.guide.ask.text') }}</p>
          <div class="form-line">
            <div class="header"><div class="title">{{ t('mcp.pairProgramming.showDialog') }}</div></div>
            <toggle [ngModel]="asks" (ngModelChange)="setAsks($event)"></toggle>
          </div>
          <div class="form-line">
            <div class="header">
              <div class="title">{{ t('mcp.close.title') }}</div>
              <div class="description">{{ t('mcp.close.desc') }}</div>
            </div>
            <select class="form-control" [(ngModel)]="ctx.mcp.closeConfirmation" (ngModelChange)="ctx.save()">
              <option value="others">{{ t('mcp.close.others') }}</option>
              <option value="always">{{ t('mcp.close.always') }}</option>
              <option value="never">{{ t('mcp.close.never') }}</option>
            </select>
          </div>
        </ng-container>
      </div>
    </div>
    <div class="modal-footer guide-foot">
      <button type="button" class="btn btn-link" (click)="modal.close('settings')">{{ t('mcp.guide.settings') }}</button>
      <span class="dots"><button type="button" *ngFor="let _ of pages; let i = index" [class.on]="i === page" (click)="page = i" [attr.aria-label]="i + 1"></button></span>
      <button type="button" class="btn btn-secondary" *ngIf="page > 0" (click)="page = page - 1">{{ t('mcp.guide.back') }}</button>
      <button type="button" class="btn btn-primary" *ngIf="page < pages.length - 1" (click)="page = page + 1">{{ t('mcp.guide.next') }}</button>
      <button type="button" class="btn btn-primary" *ngIf="page === pages.length - 1" (click)="modal.close()">{{ t('mcp.guide.done') }}</button>
    </div>
  `,
  styles: [SECTION_STYLES, `
    .guide { min-height: 21rem; padding: 1.5rem 1.75rem 0.5rem; }
    .guide h3 { margin: 0 0 0.35rem; }
    .guide p { margin: 0 0 1rem; opacity: 0.7; }
    .guide-foot { display: flex; align-items: center; gap: 0.5rem; }
    .dots { display: flex; gap: 0.4rem; margin: 0 auto; }
    .dots button { width: 8px; height: 8px; padding: 0; border: 0; border-radius: 50%; background: rgba(128, 128, 128, 0.45); cursor: pointer; }
    .dots button.on { background: var(--theme-primary, var(--bs-primary, #4a8af4)); }
  `]
})
export class McpGuideComponent implements OnInit {
  page = 0;
  readonly pages = [0, 1, 2];

  constructor(public ctx: McpSettingsContext, public modal: NgbActiveModal) { }

  ngOnInit(): void {
    this.ctx.init();
  }

  t(key: string): string {
    return this.ctx.t(key);
  }

  get asks(): boolean {
    const mode = this.ctx.mcp.pairProgrammingMode;
    return mode.enabled && mode.showConfirmationDialog;
  }

  setAsks(on: boolean): void {
    const mode = this.ctx.mcp.pairProgrammingMode;
    if (on) {
      mode.enabled = true;
    }
    mode.showConfirmationDialog = on;
    void this.ctx.save();
  }
}
