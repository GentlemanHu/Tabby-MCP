import { Component } from '@angular/core';
import { McpSettingsContext } from './settingsContext.service';
import { SECTION_STYLES } from './settingsStyles';

@Component({
  selector: 'mcp-settings-approvals',
  template: `
    <h4 class="group-title">{{ t('mcp.pairProgramming.title') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.pairProgramming.enable') }}</div>
        <div class="description">{{ t('mcp.pairProgramming.enable.desc') }}</div>
      </div>
      <toggle [(ngModel)]="pp.enabled" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <div [class.is-off]="!pp.enabled">
      <div class="form-line sub">
        <div class="header">
          <div class="title">{{ t('mcp.pairProgramming.showDialog') }}</div>
        </div>
        <toggle [(ngModel)]="pp.showConfirmationDialog" (ngModelChange)="ctx.save()"></toggle>
      </div>
      <div [class.is-off]="!pp.showConfirmationDialog">
        <div class="form-line sub">
          <div class="header">
            <div class="title">{{ t('mcp.pairProgramming.confirmFileOps') }}</div>
            <div class="description">{{ t('mcp.pairProgramming.confirmFileOps.desc') }}</div>
          </div>
          <toggle [(ngModel)]="pp.confirmFileOperations" (ngModelChange)="ctx.save()"></toggle>
        </div>
        <div class="form-line sub">
          <div class="header">
            <div class="title">{{ t('mcp.pairProgramming.confirmationSound') }}</div>
          </div>
          <toggle [(ngModel)]="pp.confirmationSound" (ngModelChange)="ctx.save()"></toggle>
        </div>
      </div>
    </div>
    <div class="callout" *ngIf="!pp.enabled || !pp.showConfirmationDialog">{{ t('mcp.pairProgramming.offWarn') }}</div>
  `,
  styles: [SECTION_STYLES]
})
export class McpApprovalsSectionComponent {
  constructor(public ctx: McpSettingsContext) { }

  get pp(): any {
    return this.ctx.mcp.pairProgrammingMode;
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }
}
