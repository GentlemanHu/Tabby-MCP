import { Component } from '@angular/core';
import { McpSettingsContext } from './settingsContext.service';
import { SECTION_STYLES } from './settingsStyles';

const MB = 1024 * 1024;

type SizeField = 'maxFileSize' | 'maxUploadSize' | 'maxDownloadSize';

@Component({
  selector: 'mcp-settings-sftp',
  template: `
    <h4 class="group-title">SFTP</h4>
    <div class="form-line">
      <div class="header">
        <div class="title">{{ t('mcp.sftp.enable') }}</div>
        <div class="description">{{ t('mcp.sftp.enable.desc') }}</div>
      </div>
      <toggle [(ngModel)]="sftp.enabled" (ngModelChange)="ctx.save()"></toggle>
    </div>
    <div [class.is-off]="!sftp.enabled">
      <div class="form-line sub" *ngFor="let field of sizeFields">
        <div class="header">
          <div class="title">{{ t(field.label) }}</div>
          <div class="description">{{ t(field.label + '.desc') }}</div>
        </div>
        <div class="unit-input">
          <input type="number" class="form-control" [ngModel]="getMb(field.key)" (change)="setMb(field.key, $any($event.target).value)"
                 [min]="field.min" [max]="field.max" [step]="field.step">
          <span class="unit">{{ t('mcp.common.mb') }}</span>
        </div>
      </div>
      <div class="form-line sub">
        <div class="header">
          <div class="title">{{ t('mcp.sftp.timeout') }}</div>
          <div class="description">{{ t('mcp.sftp.timeout.desc') }}</div>
        </div>
        <div class="unit-input">
          <input type="number" class="form-control" [ngModel]="getTimeoutSeconds()" (change)="setTimeoutSeconds($any($event.target).value)"
                 min="5" max="300" step="5">
          <span class="unit">{{ t('mcp.common.sec') }}</span>
        </div>
      </div>
    </div>
    <div class="callout info" *ngIf="sftp.enabled">{{ t('mcp.sftp.notes') }}</div>
  `,
  styles: [SECTION_STYLES]
})
export class McpSftpSectionComponent {
  readonly sizeFields: { key: SizeField; label: string; min: number; max: number; step: number }[] = [
    { key: 'maxFileSize', label: 'mcp.sftp.maxReadSize', min: 0.1, max: 100, step: 0.5 },
    { key: 'maxUploadSize', label: 'mcp.sftp.maxUploadSize', min: 0.1, max: 102400, step: 1 },
    { key: 'maxDownloadSize', label: 'mcp.sftp.maxDownloadSize', min: 0.1, max: 102400, step: 1 }
  ];

  private readonly fallback: Record<SizeField, number> = {
    maxFileSize: MB,
    maxUploadSize: 10 * 1024 * MB,
    maxDownloadSize: 10 * 1024 * MB
  };

  constructor(public ctx: McpSettingsContext) { }

  get sftp(): any {
    return this.ctx.mcp.sftp;
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(key, params);
  }

  getMb(field: SizeField): number {
    return Math.round((this.sftp[field] || this.fallback[field]) / MB * 10) / 10;
  }

  setMb(field: SizeField, value: string): void {
    const mb = Number(value);
    if (!Number.isFinite(mb) || mb <= 0) {
      return;
    }
    this.sftp[field] = Math.round(mb * MB);
    void this.ctx.save();
  }

  getTimeoutSeconds(): number {
    return Math.round((this.sftp.timeout || 60000) / 1000);
  }

  setTimeoutSeconds(value: string): void {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return;
    }
    this.sftp.timeout = Math.round(seconds * 1000);
    void this.ctx.save();
  }
}
