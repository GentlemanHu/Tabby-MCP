import { Component, OnInit } from '@angular/core';
import {
  ExecRule, LINE_ENDINGS, RULE_MODES, TEMPLATE_ESCAPES, compilePromptPattern, validateTemplate
} from '../../tools/execDrivers';
import { McpSettingsContext } from './settingsContext.service';
import { SECTION_STYLES } from './settingsStyles';

@Component({
  selector: 'mcp-settings-execution',
  template: `
    <h4 class="group-title">{{ t('mcp.group.activity') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.activity.showIndicators') }}</div>
        <div class="description">{{ t('mcp.activity.showIndicators.desc') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.activity.showIndicators" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.activity.lockInput') }}</div>
        <div class="description">{{ t('mcp.activity.lockInput.desc') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.activity.lockInput" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <div class="form-line" [class.is-off]="!ctx.mcp.activity.showIndicators">
      <div class="header">
        <div class="title">{{ t('mcp.activity.recentSeconds') }}</div>
        <div class="description">{{ t('mcp.activity.recentSeconds.desc') }}</div>
      </div>
      <div class="unit-input">
        <input type="number" class="form-control" [(ngModel)]="ctx.mcp.activity.recentSeconds" min="0" max="3600" step="5" (change)="ctx.save()">
        <span class="unit">{{ t('mcp.common.sec') }}</span>
      </div>
    </div>
    <div class="form-line" *ngIf="dockSupported">
      <div class="header">
        <div class="title">{{ t('mcp.activity.dockBadge') }}</div>
        <div class="description">{{ t('mcp.activity.dockBadge.desc') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.activity.dockBadge" (ngModelChange)="ctx.save()"></toggle>
    </div>

    <h4 class="group-title">{{ t('mcp.group.focus') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.backgroundExecution.enable') }}</div>
        <div class="description">{{ t('mcp.backgroundExecution.enable.desc') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.backgroundExecution.enabled" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <div class="form-line sub" [class.is-off]="ctx.mcp.backgroundExecution.enabled">
      <div class="header">
        <div class="title">{{ t('mcp.pairProgramming.autoFocus') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.pairProgrammingMode.autoFocusTerminal" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <div class="callout" *ngIf="ctx.mcp.backgroundExecution.enabled">{{ t('mcp.backgroundExecution.warn') }}</div>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.backgroundExecution.wakeRestored') }}</div>
        <div class="description">{{ t('mcp.backgroundExecution.wakeRestored.desc') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.backgroundExecution.wakeRestoredTabs" (ngModelChange)="ctx.save()"></toggle>
    </div>

    <h4 class="group-title">{{ t('mcp.exec.title') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.exec.autoAbortOnTimeout') }}</div>
        <div class="description">{{ t('mcp.exec.autoAbortOnTimeout.desc') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.autoAbortOnTimeout" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <div class="rules-head">
      <div>
        <div class="title">{{ t('mcp.exec.rules') }}</div>
        <div class="description">{{ t('mcp.exec.desc') }}</div>
      </div>
      <button type="button" class="btn btn-sm btn-outline-primary" (click)="addRule()">{{ t('mcp.exec.add') }}</button>
    </div>
    <div class="rule box" *ngFor="let rule of rules; let i = index" [class.disabled-rule]="!rule.enabled">
      <div class="rule-row">
        <toggle [(ngModel)]="rule.enabled" (ngModelChange)="saveRules()" [title]="t('mcp.exec.enabled')"></toggle>
        <input class="form-control" [(ngModel)]="rule.match" (change)="saveRules()" [placeholder]="t('mcp.exec.match')">
        <select class="form-control rule-mode" [(ngModel)]="rule.mode" (ngModelChange)="saveRules()">
          <option *ngFor="let mode of ruleModes" [value]="mode">{{ modeLabel(mode) }}</option>
        </select>
        <button type="button" class="btn btn-sm btn-link text-danger" (click)="removeRule(i)">{{ t('mcp.exec.remove') }}</button>
      </div>
      <ng-container *ngIf="rule.mode === 'template'">
        <textarea class="form-control mono template" rows="3" [(ngModel)]="rule.template" (change)="saveRules()"
          placeholder=":put &quot;{start}&quot;; {command}; :put &quot;{end} 0&quot;"></textarea>
        <div class="problem" *ngIf="templateProblem(rule)">{{ templateProblem(rule) }}</div>
      </ng-container>
      <div class="rule-row">
        <select class="form-control" *ngIf="rule.mode === 'template'" [(ngModel)]="rule.escape" (ngModelChange)="saveRules()" [title]="t('mcp.exec.escape')">
          <option *ngFor="let escape of templateEscapes" [value]="escape">{{ escapeLabel(escape) }}</option>
        </select>
        <select class="form-control" [(ngModel)]="rule.lineEnding" (ngModelChange)="saveRules()" [title]="t('mcp.exec.lineEnding')">
          <option *ngFor="let ending of lineEndings" [value]="ending">{{ lineEndingLabel(ending) }}</option>
        </select>
        <input class="form-control mono" [(ngModel)]="rule.promptPattern" (change)="saveRules()" [placeholder]="t('mcp.exec.promptPattern')">
        <input class="form-control idle" type="number" min="200" max="60000" step="100" [(ngModel)]="rule.idleMs" (change)="saveRules()" [placeholder]="t('mcp.exec.idleMs')">
      </div>
      <div class="problem" *ngIf="patternProblem(rule)">{{ patternProblem(rule) }}</div>
    </div>

    <h4 class="group-title">{{ t('mcp.environmentDetection.title') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.environmentDetection.enable') }}</div>
        <div class="description">{{ t('mcp.environmentDetection.enable.desc') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.environmentDetection.enabled" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <div [class.is-off]="!ctx.mcp.environmentDetection.enabled">
      <div class="form-line sub">
        <div class="header">
          <div class="title">{{ t('mcp.environmentDetection.enhanced') }}</div>
          <div class="description">{{ t('mcp.environmentDetection.enhanced.desc') }}</div>
        </div>
        <toggle [(ngModel)]="ctx.mcp.environmentDetection.useEnhancedHeuristics" (ngModelChange)="ctx.save()"></toggle>
      </div>
      <div class="form-line sub">
        <div class="header">
          <div class="title">{{ t('mcp.environmentDetection.mode') }}</div>
          <div class="description">{{ t('mcp.environmentDetection.mode.desc') }}</div>
        </div>
        <select class="form-control" [(ngModel)]="ctx.mcp.environmentDetection.mode" (ngModelChange)="ctx.save()">
          <option value="heuristic">{{ t('mcp.environmentDetection.mode.heuristic') }}</option>
          <option value="active">{{ t('mcp.environmentDetection.mode.active') }}</option>
        </select>
      </div>
    </div>
    <div class="callout" *ngIf="ctx.mcp.environmentDetection.enabled">{{ t('mcp.environmentDetection.warn') }}</div>

    <h4 class="group-title">{{ t('mcp.experimental.title') }}</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.experimental.streamCapture.label') }}</div>
        <div class="description">{{ t('mcp.experimental.streamCapture.desc') }}</div>
      </div>
      <toggle [(ngModel)]="ctx.mcp.useStreamCapture" (ngModelChange)="ctx.save()"></toggle>
    </div>
  `,
  styles: [SECTION_STYLES, `
    .rules-head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.6rem 0; }
    .rules-head .description { font-size: 13px; opacity: 0.5; max-width: 36rem; }
    .rule { display: flex; flex-direction: column; gap: 0.5rem; margin-bottom: 0.5rem; }
    .rule.disabled-rule { opacity: 0.6; }
    .rule-row { display: flex; align-items: center; gap: 0.5rem; }
    .rule-row .form-control { flex: 1 1 0; min-width: 0; }
    .rule-row .rule-mode { flex: 0 0 11rem; }
    .rule-row .idle { flex: 0 0 7rem; }
    .template { font-size: 0.85em; }
    .problem { font-size: 12px; color: var(--bs-warning, #e0a800); }
  `]
})
export class McpExecutionSectionComponent implements OnInit {
  rules: ExecRule[] = [];
  readonly ruleModes = RULE_MODES;
  readonly lineEndings = LINE_ENDINGS;
  readonly templateEscapes = TEMPLATE_ESCAPES;
  readonly dockSupported = typeof process !== 'undefined' && (process.platform === 'darwin' || process.platform === 'linux');

  constructor(public ctx: McpSettingsContext) { }

  ngOnInit(): void {
    const stored = this.ctx.mcp.execRules;
    this.rules = Array.isArray(stored) ? stored.map((rule: ExecRule) => ({ ...rule })) : [];
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }

  addRule(): void {
    this.rules.push({
      id: `rule_${Date.now().toString(36)}`,
      enabled: true,
      match: '',
      mode: 'raw',
      lineEnding: 'auto',
      escape: 'none'
    });
    void this.saveRules();
  }

  removeRule(index: number): void {
    this.rules.splice(index, 1);
    void this.saveRules();
  }

  async saveRules(): Promise<void> {
    this.ctx.mcp.execRules = this.rules.map(rule => {
      const copy: ExecRule = { ...rule, match: (rule.match || '').trim() };
      const idle = Number(rule.idleMs);
      if (rule.idleMs === undefined || rule.idleMs === null || (rule.idleMs as any) === '' || !Number.isFinite(idle)) {
        delete copy.idleMs;
      } else {
        copy.idleMs = idle;
      }
      if (!copy.promptPattern) {
        delete copy.promptPattern;
      }
      if (copy.mode !== 'template') {
        delete copy.template;
      }
      return copy;
    });
    await this.ctx.config.save();
    this.ctx.flash(this.t('mcp.common.saved'));
  }

  templateProblem(rule: ExecRule): string | null {
    return rule.mode === 'template' ? validateTemplate(rule.template) : null;
  }

  patternProblem(rule: ExecRule): string | null {
    return compilePromptPattern(rule.promptPattern).error || null;
  }

  modeLabel(mode: string): string {
    const names: Record<string, string> = {
      auto: this.t('mcp.exec.mode.auto'),
      raw: this.t('mcp.exec.mode.raw'),
      template: this.t('mcp.exec.mode.template'),
      osc133: 'OSC 133',
      powershell: 'PowerShell',
      cmd: 'cmd.exe'
    };
    return names[mode] || mode;
  }

  lineEndingLabel(ending: string): string {
    return ending === 'auto' ? this.t('mcp.exec.lineEnding.auto') : ending.toUpperCase();
  }

  escapeLabel(escape: string): string {
    const names: Record<string, string> = {
      'none': this.t('mcp.exec.escape.none'),
      'posix-single': "POSIX '…'",
      'powershell-single': "PowerShell '…'",
      'double-quote': '"…"'
    };
    return names[escape] || escape;
  }
}
