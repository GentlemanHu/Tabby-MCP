import { Component } from '@angular/core';
import { McpSettingsContext } from './settingsContext.service';
import { SECTION_STYLES } from './settingsStyles';

/** Everything about how AI activity is shown; the options do not change what AI clients can do. */
@Component({
  selector: 'mcp-settings-appearance',
  template: `
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.activity.showIndicators') }}</div>
        <div class="description">{{ t('mcp.activity.showIndicators.desc') }}</div>
      </div>
      <toggle [(ngModel)]="activity.showIndicators" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <div [class.is-off]="!activity.showIndicators">
      <h4 class="group-title">{{ t('mcp.look.tabs') }}</h4>
      <mcp-settings-tab-style></mcp-settings-tab-style>

      <h4 class="group-title">{{ t('mcp.look.terminal') }}</h4>
      <div class="form-line">
        <div class="header">
          <div class="title">{{ t('mcp.look.chip') }}</div>
        </div>
        <select class="form-control" [(ngModel)]="activity.terminalChip" (ngModelChange)="ctx.save()">
          <option value="always">{{ t('mcp.look.chip.always') }}</option>
          <option value="busy">{{ t('mcp.look.chip.busy') }}</option>
          <option value="never">{{ t('mcp.look.chip.never') }}</option>
        </select>
      </div>
      <div class="form-line" *ngIf="activity.terminalChip === 'always'">
        <div class="header">
          <div class="title">{{ t('mcp.activity.recentSeconds') }}</div>
          <div class="description">{{ t('mcp.activity.recentSeconds.desc') }}</div>
        </div>
        <div class="unit-input">
          <input type="number" class="form-control" [(ngModel)]="activity.recentSeconds" min="0" max="3600" step="5" (change)="ctx.save()">
          <span class="unit">{{ t('mcp.common.sec') }}</span>
        </div>
      </div>
      <div class="form-line">
        <div class="header"><div class="title">{{ t('mcp.look.frame') }}</div></div>
        <toggle [(ngModel)]="activity.frame" (ngModelChange)="ctx.save()"></toggle>
      </div>
    </div>
    <div class="form-line" *ngIf="dockSupported">
      <div class="header">
        <div class="title">{{ t('mcp.activity.dockBadge') }}</div>
        <div class="description">{{ t('mcp.activity.dockBadge.desc') }}</div>
      </div>
      <toggle [(ngModel)]="activity.dockBadge" (ngModelChange)="ctx.save()"></toggle>
    </div>
  `,
  styles: [SECTION_STYLES]
})
export class McpAppearanceSectionComponent {
  readonly dockSupported = typeof process !== 'undefined' && (process.platform === 'darwin' || process.platform === 'linux');

  constructor(public ctx: McpSettingsContext) { }

  get activity(): any {
    return this.ctx.mcp.activity;
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }
}
