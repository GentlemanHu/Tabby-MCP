import { Component, OnInit, OnDestroy } from '@angular/core';
import { ConfigService, HostAppService, HostWindowService, Platform } from 'tabby-core';
import { Subscription } from 'rxjs';
import { McpService } from '../services/mcpService';
import { McpLoggerService } from '../services/mcpLogger.service';
import { McpI18nService } from '../services/i18n.service';
import { DialogService } from '../services/dialog.service';
import { PluginUpdateService } from '../services/pluginUpdate.service';
import { SFTPToolCategory } from '../tools/sftp';
import { PLUGIN_VERSION } from '../version';
import {
  ExecRule, LINE_ENDINGS, RULE_MODES, TEMPLATE_ESCAPES, compilePromptPattern, validateTemplate
} from '../tools/execDrivers';

/**
 * MCP Settings Tab Component with i18n support
 */
@Component({
  selector: 'mcp-settings-tab',
  template: `
    <div class="mcp-settings">
      <div class="header-row">
        <h3>🔌 {{ t('mcp.settings.title') }}</h3>
        <div class="header-right">
          <div class="header-icons">
            <button type="button" class="header-icon" (click)="openUrl('https://github.com/GentlemanHu/Tabby-MCP')" title="GitHub" aria-label="GitHub">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82A7.68 7.68 0 0 1 8 3.87c.67 0 1.35.09 1.98.26 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>
            </button>
            <button type="button" class="header-icon" (click)="openUrl('https://www.npmjs.com/package/tabby-mcp-server')" title="npm" aria-label="npm">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M0 0v16h16V0zm13.2 13.2h-2.4V5.6H8v7.6H2.8V2.8h10.4z"/></svg>
            </button>
            <button type="button" class="header-icon" (click)="openUrl('https://github.com/GentlemanHu/Tabby-MCP/issues')" title="{{ t('mcp.about.issues') }}" [attr.aria-label]="t('mcp.about.issues')">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1.2a6.8 6.8 0 1 0 0 13.6A6.8 6.8 0 0 0 8 1.2zm0 2.1a1.15 1.15 0 1 1 0 2.3 1.15 1.15 0 0 1 0-2.3zM6.7 12.2V7.1h2.6v5.1H6.7z"/></svg>
            </button>
            <button type="button" class="header-icon" (click)="openUrl('mailto:justfeelingme@gmail.com')" title="Email" aria-label="Email">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M1.2 2.4h13.6c.4 0 .8.3.8.8v9.6c0 .4-.4.8-.8.8H1.2c-.4 0-.8-.4-.8-.8V3.2c0-.5.4-.8.8-.8zm.6 1.5 6.2 4.3 6.2-4.3H1.8zm12.4 8.5V5.1L8 9.4 1.8 5.1v7.3h12.4z"/></svg>
            </button>
          </div>
          <span class="version-badge" (click)="openUrl('https://github.com/GentlemanHu/Tabby-MCP/releases')">v{{ version }}</span>
        </div>
      </div>
      <div class="form-group">
        <label>{{ t('mcp.server.status') }}</label>
        <div class="status-container">
          <span class="status-indicator" [class.running]="isRunning"></span>
          <span>{{ isRunning ? t('mcp.server.running') : t('mcp.server.stopped') }}</span>
          <span *ngIf="isRunning" class="connection-count">
            ({{ t('mcp.server.connections', {count: activeConnections}) }})
          </span>
        </div>
        <div class="button-group mt-2">
          <button class="btn btn-primary" (click)="toggleServer()">
            {{ isRunning ? t('mcp.server.stop') : t('mcp.server.start') }}
          </button>
          <button class="btn btn-secondary" (click)="restartServer()" *ngIf="isRunning">
            {{ t('mcp.server.restart') }}
          </button>
          <button class="btn btn-outline-info" (click)="openMonitor()" title="{{ t('mcp.monitor.connections') }}">
            📋 {{ t('mcp.monitor.connections') }}
          </button>
          <button class="btn btn-outline-success" (click)="openTransferMonitor()" title="{{ t('mcp.monitor.transfers') }}">
            📤 {{ t('mcp.monitor.transfers') }}
          </button>
        </div>
      </div>
      <hr />
      <div class="form-group">
        <label>{{ t('mcp.config.port') }}</label>
        <input type="number" class="form-control" [(ngModel)]="config.store.mcp.port"
               placeholder="3001" min="1024" max="65535" (change)="saveConfig()">
        <small class="form-text text-muted">{{ t('mcp.config.port.desc') }}</small>
      </div>
      <div class="form-group">
        <label>{{ t('mcp.config.bindAddress') }}</label>
        <input type="text" class="form-control" [(ngModel)]="config.store.mcp.bindAddress"
               placeholder="127.0.0.1" (change)="saveConfig()">
        <small class="form-text text-muted">{{ t('mcp.config.bindAddress.desc') }}</small>
        <small class="form-text text-warning" *ngIf="isWideBind()">{{ t('mcp.config.bindAddress.warn') }}</small>
      </div>
      <div class="form-group">
        <label>{{ t('mcp.config.allowedHostnames') }}</label>
        <input type="text" class="form-control" [(ngModel)]="allowedHostnamesText"
               placeholder="example.com, my-host.local" (change)="saveAllowedHostnames()">
        <small class="form-text text-muted">{{ t('mcp.config.allowedHostnames.desc') }}</small>
      </div>
      <div class="form-group">
        <label>{{ t('mcp.auth.title') }}</label>
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.authentication.enabled" (change)="saveConfig()">
            {{ t('mcp.auth.require') }}
          </label>
        </div>
        <div class="input-group mt-2">
          <input class="form-control" [(ngModel)]="newApiKeyName" [placeholder]="t('mcp.auth.keyName')">
          <button class="btn btn-primary" type="button" (click)="createApiKey()">{{ t('mcp.auth.create') }}</button>
        </div>
        <div class="alert alert-warning mt-2" *ngIf="newApiKeySecret">
          <strong>{{ t('mcp.auth.created') }}</strong><br>
          <code>{{ newApiKeySecret }}</code>
          <div class="button-group mt-2">
            <button class="btn btn-sm btn-primary" type="button" (click)="copyApiKey()">{{ t('mcp.auth.copyKey') }}</button>
            <button class="btn btn-sm btn-outline-primary" type="button" (click)="copyAuthenticatedConfig()">{{ t('mcp.auth.copyConfig') }}</button>
            <button class="btn btn-sm btn-secondary" type="button" (click)="clearNewApiKey()">{{ t('mcp.auth.saved') }}</button>
          </div>
          <small class="d-block mt-2">{{ t('mcp.auth.oneTimeHint') }}</small>
        </div>
        <div *ngFor="let key of apiKeys" class="mt-2">
          <code>{{ key.keyPrefix }}...</code> {{ key.name }}
          <button class="btn btn-sm btn-outline-danger ml-2" type="button" (click)="revokeApiKey(key.id)" *ngIf="!key.revokedAt">{{ t('mcp.auth.revoke') }}</button>
        </div>
      </div>
      <div class="update-banner" *ngIf="updateAvailable">
        <div>
          <strong>{{ t('mcp.update.available', {version: latestVersion}) }}</strong>
          <div class="update-detail">{{ t('mcp.update.current', {version: version}) }}</div>
        </div>
        <button class="btn btn-primary" (click)="installUpdate()" [disabled]="updateBusy">
          {{ updateBusy ? t('mcp.update.installing') : t('mcp.update.install') }}
        </button>
      </div>
      <div class="form-text text-danger" *ngIf="updateError">{{ updateError }}</div>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.startOnBoot" (change)="saveConfig()">
            {{ t('mcp.config.startOnBoot') }}
          </label>
        </div>
      </div>
      <hr />
      <h4>📝 {{ t('mcp.logging.title') }}</h4>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.enableLogging" (change)="saveConfig()">
            {{ t('mcp.logging.enable') }}
          </label>
        </div>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.enableLogging">
        <label>{{ t('mcp.logging.level') }}</label>
        <select class="form-control" [(ngModel)]="config.store.mcp.logLevel" (change)="saveConfig()">
          <option value="debug">{{ t('mcp.logging.level.debug') }}</option>
          <option value="info">{{ t('mcp.logging.level.info') }}</option>
          <option value="warn">{{ t('mcp.logging.level.warn') }}</option>
          <option value="error">{{ t('mcp.logging.level.error') }}</option>
        </select>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.enableLogging">
        <button class="btn btn-sm btn-secondary" (click)="viewLogs()">{{ t('mcp.logging.viewLogs') }}</button>
        <button class="btn btn-sm btn-outline-secondary ml-2" (click)="exportLogsToFile()">{{ t('mcp.logging.exportJson') }}</button>
        <button class="btn btn-sm btn-outline-secondary ml-2" (click)="clearLogs()">{{ t('mcp.logging.clearLogs') }}</button>
        <span class="log-status" *ngIf="logStatus">{{ logStatus }}</span>
      </div>
      <pre class="log-panel" *ngIf="showLogs">{{ logText }}</pre>
      <hr />
      <h4>🤝 {{ t('mcp.pairProgramming.title') }}</h4>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.pairProgrammingMode.enabled" (change)="saveConfig()">
            {{ t('mcp.pairProgramming.enable') }}
          </label>
        </div>
        <small class="form-text text-muted">
          {{ t('mcp.pairProgramming.enable.desc') }}
        </small>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.pairProgrammingMode.enabled">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.pairProgrammingMode.showConfirmationDialog" (change)="saveConfig()">
            {{ t('mcp.pairProgramming.showDialog') }}
          </label>
        </div>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.pairProgrammingMode.enabled && config.store.mcp.pairProgrammingMode.showConfirmationDialog">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.pairProgrammingMode.confirmationSound" (change)="saveConfig()">
            {{ t('mcp.pairProgramming.confirmationSound') }}
          </label>
        </div>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.pairProgrammingMode.enabled && config.store.mcp.pairProgrammingMode.showConfirmationDialog">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.pairProgrammingMode.confirmFileOperations" (change)="saveConfig()">
            {{ t('mcp.pairProgramming.confirmFileOps') }}
          </label>
        </div>
        <small class="form-text text-muted">
          {{ t('mcp.pairProgramming.confirmFileOps.desc') }}
        </small>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.pairProgrammingMode.enabled">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.pairProgrammingMode.autoFocusTerminal" (change)="saveConfig()">
            {{ t('mcp.pairProgramming.autoFocus') }}
          </label>
        </div>
      </div>
      <hr />
      <h4>🎯 {{ t('mcp.sessionTracking.title') }}</h4>
      <small class="form-text text-muted mb-2">
        {{ t('mcp.sessionTracking.desc') }}
      </small>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.sessionTracking.useStableIds" (change)="saveConfig()">
            {{ t('mcp.sessionTracking.stableIds') }}
          </label>
        </div>
        <small class="form-text text-muted">
          {{ t('mcp.sessionTracking.stableIds.desc') }}
        </small>
      </div>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.sessionTracking.includeProfileInfo" (change)="saveConfig()">
            {{ t('mcp.sessionTracking.profileInfo') }}
          </label>
        </div>
      </div>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.sessionTracking.includePid" (change)="saveConfig()">
            {{ t('mcp.sessionTracking.pid') }}
          </label>
        </div>
      </div>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.sessionTracking.includeCwd" (change)="saveConfig()">
            {{ t('mcp.sessionTracking.cwd') }}
          </label>
        </div>
      </div>
      <hr />
      <h4>🔄 {{ t('mcp.backgroundExecution.title') }}</h4>
      <small class="form-text text-muted mb-2">
        {{ t('mcp.backgroundExecution.desc') }}
      </small>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.backgroundExecution.enabled" (change)="saveConfig()">
            {{ t('mcp.backgroundExecution.enable') }}
          </label>
        </div>
        <small class="form-text text-muted">
          {{ t('mcp.backgroundExecution.enable.desc') }}
        </small>
      </div>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.backgroundExecution.wakeRestoredTabs" (change)="saveConfig()">
            {{ t('mcp.backgroundExecution.wakeRestored') }}
          </label>
        </div>
        <small class="form-text text-muted">
          {{ t('mcp.backgroundExecution.wakeRestored.desc') }}
        </small>
      </div>
      <div class="alert alert-warning" *ngIf="config.store.mcp.backgroundExecution.enabled">
        <strong>⚠️ {{ t('mcp.backgroundExecution.warning.title') }}</strong>
        <ul class="mb-0">
          <li>{{ t('mcp.backgroundExecution.warning.visibility') }}</li>
          <li>{{ t('mcp.backgroundExecution.warning.conflicts') }}</li>
          <li>{{ t('mcp.backgroundExecution.warning.splitPanes') }}</li>
          <li>{{ t('mcp.backgroundExecution.warning.dangerous') }}</li>
        </ul>
        <hr class="my-2"/>
        <strong>✅ {{ t('mcp.backgroundExecution.safety.title') }}</strong>
        <ul class="mb-0">
          <li>{{ t('mcp.backgroundExecution.safety.pairProgramming') }}</li>
          <li>{{ t('mcp.backgroundExecution.safety.sessionId') }}</li>
          <li>{{ t('mcp.backgroundExecution.safety.monitor') }}</li>
        </ul>
      </div>
      <hr />
      <h4>🧭 {{ t('mcp.environmentDetection.title') }}</h4>
      <small class="form-text text-muted mb-2">
        {{ t('mcp.environmentDetection.desc') }}
      </small>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.environmentDetection.enabled" (change)="saveConfig()">
            {{ t('mcp.environmentDetection.enable') }}
          </label>
        </div>
        <small class="form-text text-muted">
          {{ t('mcp.environmentDetection.enable.desc') }}
        </small>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.environmentDetection.enabled">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.environmentDetection.useEnhancedHeuristics" (change)="saveConfig()">
            {{ t('mcp.environmentDetection.enhanced') }}
          </label>
        </div>
        <small class="form-text text-muted">
          {{ t('mcp.environmentDetection.enhanced.desc') }}
        </small>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.environmentDetection.enabled">
        <label>{{ t('mcp.environmentDetection.mode') }}</label>
        <select class="form-control" [(ngModel)]="config.store.mcp.environmentDetection.mode" (change)="saveConfig()">
          <option value="heuristic">{{ t('mcp.environmentDetection.mode.heuristic') }}</option>
          <option value="active">{{ t('mcp.environmentDetection.mode.active') }}</option>
        </select>
        <small class="form-text text-muted">
          {{ t('mcp.environmentDetection.mode.desc') }}
        </small>
      </div>
      <div class="alert alert-warning" *ngIf="config.store.mcp.environmentDetection.enabled">
        <strong>⚠️ {{ t('mcp.environmentDetection.warning.title') }}</strong>
        <ul class="mb-0">
          <li>{{ t('mcp.environmentDetection.warning.heuristic') }}</li>
          <li>{{ t('mcp.environmentDetection.warning.transient') }}</li>
          <li>{{ t('mcp.environmentDetection.warning.customPrompt') }}</li>
          <li>{{ t('mcp.environmentDetection.warning.verify') }}</li>
        </ul>
      </div>
      <hr />
      <h4>⌨️ {{ t('mcp.exec.title') }}</h4>
      <small class="form-text text-muted mb-2">{{ t('mcp.exec.desc') }}</small>
      <div class="form-group mt-2">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.autoAbortOnTimeout" (change)="saveConfig()">
            {{ t('mcp.exec.autoAbortOnTimeout') }}
          </label>
        </div>
        <small class="form-text text-muted">{{ t('mcp.exec.autoAbortOnTimeout.desc') }}</small>
      </div>
      <div class="exec-rule" *ngFor="let rule of execRules; let i = index">
        <div class="exec-rule-row">
          <input type="checkbox" [(ngModel)]="rule.enabled" (change)="saveExecRules()" [title]="t('mcp.exec.enabled')">
          <input class="form-control" [(ngModel)]="rule.match" (change)="saveExecRules()" [placeholder]="t('mcp.exec.match')">
          <select class="form-control" [(ngModel)]="rule.mode" (change)="saveExecRules()">
            <option *ngFor="let mode of ruleModes" [value]="mode">{{ modeLabel(mode) }}</option>
          </select>
          <button class="btn btn-sm btn-outline-danger" type="button" (click)="removeExecRule(i)">{{ t('mcp.exec.remove') }}</button>
        </div>
        <ng-container *ngIf="rule.mode === 'template'">
          <textarea class="form-control mt-2 exec-template" rows="3" [(ngModel)]="rule.template" (change)="saveExecRules()"
            placeholder=":put &quot;{start}&quot;; {command}; :put &quot;{end} 0&quot;"></textarea>
          <small class="form-text text-warning" *ngIf="templateProblem(rule)">{{ templateProblem(rule) }}</small>
        </ng-container>
        <div class="exec-rule-row mt-2">
          <select class="form-control" *ngIf="rule.mode === 'template'" [(ngModel)]="rule.escape" (change)="saveExecRules()" [title]="t('mcp.exec.escape')">
            <option *ngFor="let escape of templateEscapes" [value]="escape">{{ escapeLabel(escape) }}</option>
          </select>
          <select class="form-control" [(ngModel)]="rule.lineEnding" (change)="saveExecRules()" [title]="t('mcp.exec.lineEnding')">
            <option *ngFor="let ending of lineEndings" [value]="ending">{{ lineEndingLabel(ending) }}</option>
          </select>
          <input class="form-control" [(ngModel)]="rule.promptPattern" (change)="saveExecRules()" [placeholder]="t('mcp.exec.promptPattern')">
          <input class="form-control exec-idle" type="number" min="200" max="60000" step="100" [(ngModel)]="rule.idleMs" (change)="saveExecRules()" [placeholder]="t('mcp.exec.idleMs')">
        </div>
        <small class="form-text text-warning" *ngIf="patternProblem(rule)">{{ patternProblem(rule) }}</small>
      </div>
      <button class="btn btn-sm btn-outline-primary mt-1" type="button" (click)="addExecRule()">{{ t('mcp.exec.add') }}</button>
      <hr />
      <h4>🧪 {{ t('mcp.experimental.title') || 'Experimental Features' }}</h4>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.useStreamCapture" (change)="saveConfig()">
            {{ t('mcp.experimental.streamCapture.label') }}
          </label>
        </div>
        <small class="form-text text-muted">
            {{ t('mcp.experimental.streamCapture.desc') }}
        </small>
        <div class="alert alert-info mt-2" *ngIf="config.store.mcp.useStreamCapture">
            <strong>ℹ️ Note:</strong> {{ t('mcp.experimental.streamCapture.note') }}
        </div>
      </div>
      <hr />
      <h4>📁 {{ t('mcp.sftp.title') }}</h4>
      <small class="form-text text-muted mb-2">
        {{ t('mcp.sftp.desc') }}
      </small>
      <div class="form-group">
        <div class="checkbox">
          <label>
            <input type="checkbox" [(ngModel)]="config.store.mcp.sftp.enabled" (change)="saveConfig()">
            {{ t('mcp.sftp.enable') }}
          </label>
        </div>
        <small class="form-text text-muted">
          {{ t('mcp.sftp.enable.desc') }}
        </small>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.sftp.enabled">
        <label>{{ t('mcp.sftp.maxReadSize') }}</label>
        <div class="input-group">
          <input type="number" class="form-control" [ngModel]="getMaxFileSizeMB()"
                 (ngModelChange)="setMaxFileSizeMB($event)" placeholder="1" min="0.1" max="100" step="0.5">
          <div class="input-group-append">
            <span class="input-group-text">{{ t('mcp.common.mb') }}</span>
          </div>
        </div>
        <small class="form-text text-muted">{{ t('mcp.sftp.maxReadSize.desc') }}</small>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.sftp.enabled">
        <label>{{ t('mcp.sftp.maxUploadSize') }}</label>
        <div class="input-group">
          <input type="number" class="form-control" [ngModel]="getMaxUploadSizeMB()"
                 (ngModelChange)="setMaxUploadSizeMB($event)" placeholder="10" min="0.1" max="102400" step="1">
          <div class="input-group-append">
            <span class="input-group-text">{{ t('mcp.common.mb') }}</span>
          </div>
        </div>
        <small class="form-text text-muted">{{ t('mcp.sftp.maxUploadSize.desc') }}</small>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.sftp.enabled">
        <label>{{ t('mcp.sftp.maxDownloadSize') }}</label>
        <div class="input-group">
          <input type="number" class="form-control" [ngModel]="getMaxDownloadSizeMB()"
                 (ngModelChange)="setMaxDownloadSizeMB($event)" placeholder="10" min="0.1" max="102400" step="1">
          <div class="input-group-append">
            <span class="input-group-text">{{ t('mcp.common.mb') }}</span>
          </div>
        </div>
        <small class="form-text text-muted">{{ t('mcp.sftp.maxDownloadSize.desc') }}</small>
      </div>
      <div class="form-group" *ngIf="config.store.mcp.sftp.enabled">
        <label>{{ t('mcp.sftp.timeout') }}</label>
        <div class="input-group">
          <input type="number" class="form-control" [ngModel]="getTimeoutSeconds()"
                 (ngModelChange)="setTimeoutSeconds($event)" placeholder="60" min="5" max="300" step="5">
          <div class="input-group-append">
            <span class="input-group-text">{{ t('mcp.common.sec') }}</span>
          </div>
        </div>
        <small class="form-text text-muted">{{ t('mcp.sftp.timeout.desc') }}</small>
      </div>
      <div class="alert alert-info" *ngIf="config.store.mcp.sftp.enabled">
        <strong>ℹ️ {{ t('mcp.sftp.notes.title') }}</strong>
        <ul class="mb-0">
          <li>{{ t('mcp.sftp.notes.binary') }}</li>
          <li>{{ t('mcp.sftp.notes.memory') }}</li>
          <li>{{ t('mcp.sftp.notes.overwrite') }}</li>
          <li>{{ t('mcp.sftp.notes.limit') }}</li>
        </ul>
      </div>
      <hr />
      <h4>⏱️ {{ t('mcp.timing.title') }}</h4>
      <small class="form-text text-muted mb-2">
        {{ t('mcp.timing.desc') }}
      </small>
      <div class="form-group">
        <label>{{ t('mcp.timing.pollInterval') }}</label>
        <input type="number" class="form-control" [(ngModel)]="config.store.mcp.timing.pollInterval"
               placeholder="100" min="50" max="1000" (change)="saveConfig()">
        <small class="form-text text-muted">{{ t('mcp.timing.pollInterval.desc') }}</small>
      </div>
      <div class="form-group">
        <label>{{ t('mcp.timing.initialDelay') }}</label>
        <input type="number" class="form-control" [(ngModel)]="config.store.mcp.timing.initialDelay"
               placeholder="0" min="0" max="5000" (change)="saveConfig()">
        <small class="form-text text-muted">{{ t('mcp.timing.initialDelay.desc') }}</small>
      </div>
      <div class="form-group">
        <label>{{ t('mcp.timing.sessionStableChecks') }}</label>
        <input type="number" class="form-control" [(ngModel)]="config.store.mcp.timing.sessionStableChecks"
               placeholder="5" min="1" max="20" (change)="saveConfig()">
        <small class="form-text text-muted">{{ t('mcp.timing.sessionStableChecks.desc') }}</small>
      </div>
      <div class="form-group">
        <label>{{ t('mcp.timing.sessionPollInterval') }}</label>
        <input type="number" class="form-control" [(ngModel)]="config.store.mcp.timing.sessionPollInterval"
               placeholder="200" min="100" max="2000" (change)="saveConfig()">
        <small class="form-text text-muted">{{ t('mcp.timing.sessionPollInterval.desc') }}</small>
      </div>
      <hr />
      <h4>🔗 {{ t('mcp.connectionInfo.title') }}</h4>
      <div class="connection-info">
        <p><strong>{{ t('mcp.connectionInfo.streamable') }}</strong> <code>{{ getMcpUrl() }}</code></p>
        <p><strong>{{ t('mcp.connectionInfo.legacySse') }}</strong> <code>{{ getSseUrl() }}</code></p>
        <p><strong>{{ t('mcp.connectionInfo.healthCheck') }}</strong> <code>{{ getHealthUrl() }}</code></p>
        <div class="mt-3">
          <p class="text-muted">{{ t('mcp.connectionInfo.addToClient') }}</p>
          <pre class="config-example">{{getConfigExample()}}</pre>
          <button class="btn btn-sm btn-outline-primary" (click)="copyConfig()">{{ t('mcp.connectionInfo.copyConfig') }}</button>
        </div>
      </div>
      <div class="save-status mt-3" *ngIf="saveMessage">
        <span class="text-success">{{ saveMessage }}</span>
      </div>
      <!-- Connection Monitor Modal -->
      <div class="modal-overlay" *ngIf="showMonitor" (click)="closeMonitor()">
        <div class="modal-content" (click)="$event.stopPropagation()">
          <div class="modal-header">
            <h4>{{ t('mcp.monitor.activeConnections') }} ({{ sessions.length }})</h4>
            <button class="action-btn" (click)="closeMonitor()">✕</button>
          </div>
          <div class="modal-body">
            <table class="session-table">
              <thead>
                <tr>
                  <th>{{ t('mcp.monitor.type') }}</th>
                  <th>{{ t('mcp.monitor.sessionClient') }}</th>
                  <th>{{ t('mcp.monitor.duration') }}</th>
                  <th>{{ t('mcp.monitor.lastActivity') }}</th>
                  <th>{{ t('mcp.monitor.action') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let s of sessions">
                  <td>
                    <span class="badge" [class.badge-success]="s.type==='streamable'" [class.badge-info]="s.type==='sse'">{{ s.type }}</span>
                  </td>
                  <td>
                    <div class="mono" title="{{s.id}}">{{ s.id.slice(0, 8) }}...</div>
                    <div style="font-size:0.8em; opacity:0.6" *ngIf="s.userAgent">{{ s.userAgent.substring(0, 40) }}...</div>
                  </td>
                  <td>{{ formatDuration(now - s.startTime) }}</td>
                  <td>
                    <div>{{ formatTime(s.lastActive) }}</div>
                    <div style="font-size:0.85em; color: #88c0d0; font-weight: bold">{{ s.lastActivity }}</div>
                    <div style="margin-top:4px" *ngIf="s.history && s.history.length">
                       <div style="font-size:0.75em; opacity:0.5; margin-bottom:2px">{{ t('mcp.monitor.history') }}</div>
                       <ul class="history-list">
                         <li *ngFor="let h of s.history">{{ h }}</li>
                       </ul>
                    </div>
                  </td>
                  <td>
                    <button class="action-btn btn-danger-sm" (click)="closeSession(s.id)">{{ t('mcp.monitor.disconnect') }}</button>
                  </td>
                </tr>
                <tr *ngIf="sessions.length === 0">
                  <td colspan="5" style="text-align: center; padding: 2rem; opacity: 0.6">{{ t('mcp.monitor.noConnections') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="modal-header" style="border-top: 1px solid rgba(255,255,255,0.1); border-bottom: none; justify-content: flex-end; padding: 0.75rem;">
             <button class="btn btn-secondary btn-sm" (click)="refreshSessions()">{{ t('mcp.monitor.refresh') }}</button>
             <button class="btn btn-primary btn-sm ml-2" (click)="closeMonitor()">{{ t('mcp.monitor.close') }}</button>
          </div>
        </div>
      </div>
      <!-- Transfer Monitor Modal -->
      <div class="modal-overlay" *ngIf="showTransferMonitor" (click)="closeTransferMonitor()">
        <div class="modal-content" (click)="$event.stopPropagation()">
          <div class="modal-header">
            <h4>📤 {{ t('mcp.monitor.sftpTransfers') }} ({{ transfers.length }})</h4>
            <button class="action-btn" (click)="closeTransferMonitor()">✕</button>
          </div>
          <div class="modal-body">
            <table class="session-table">
              <thead>
                <tr>
                  <th>{{ t('mcp.monitor.type') }}</th>
                  <th>{{ t('mcp.monitor.file') }}</th>
                  <th>{{ t('mcp.monitor.connection') }}</th>
                  <th>{{ t('mcp.monitor.progress') }}</th>
                  <th>{{ t('mcp.monitor.status') }}</th>
                  <th>{{ t('mcp.monitor.action') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let tr of transfers">
                  <td>
                    <span class="transfer-type" [class.upload]="tr.type==='upload'" [class.download]="tr.type==='download'">
                      {{ tr.type === 'upload' ? '↑' : '↓' }}
                    </span>
                  </td>
                  <td>
                    <div class="mono" title="{{tr.remotePath}}">{{ getFileName(tr.remotePath) }}</div>
                    <div style="font-size:0.75em; opacity:0.5">{{ tr.remotePath }}</div>
                  </td>
                  <td>{{ tr.connectionName }}</td>
                  <td>
                    <div class="progress-bar-container">
                      <div class="progress-bar-fill" [style.width.%]="tr.progress"></div>
                      <span class="progress-text">{{ tr.progress }}%</span>
                    </div>
                    <div style="font-size:0.75em; opacity:0.6">
                      <span *ngIf="tr.speed">{{ formatBytes(tr.speed) }}/s</span>
                      <span *ngIf="tr.bytesTransferred"> · {{ formatBytes(tr.bytesTransferred) }} / {{ formatBytes(tr.totalBytes) }}</span>
                    </div>
                  </td>
                  <td>
                    <span class="status-badge" [class.pending]="tr.status==='pending'" [class.running]="tr.status==='running'"
                          [class.completed]="tr.status==='completed'" [class.failed]="tr.status==='failed'" [class.cancelled]="tr.status==='cancelled'">
                      {{ tr.status }}
                    </span>
                  </td>
                  <td>
                    <button class="action-btn btn-danger-sm" (click)="cancelTransfer(tr.id)" *ngIf="tr.status==='pending' || tr.status==='running'">{{ t('mcp.monitor.cancel') }}</button>
                  </td>
                </tr>
                <tr *ngIf="transfers.length === 0">
                  <td colspan="6" style="text-align: center; padding: 2rem; opacity: 0.6">{{ t('mcp.monitor.noTransfers') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="modal-header" style="border-top: 1px solid rgba(255,255,255,0.1); border-bottom: none; justify-content: flex-end; padding: 0.75rem;">
             <button class="btn btn-secondary btn-sm" (click)="clearCompletedTransfers()">{{ t('mcp.monitor.clearHistory') }}</button>
             <button class="btn btn-secondary btn-sm ml-2" (click)="refreshTransfers()">{{ t('mcp.monitor.refresh') }}</button>
             <button class="btn btn-primary btn-sm ml-2" (click)="closeTransferMonitor()">{{ t('mcp.monitor.close') }}</button>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .mcp-settings {
      padding: 1rem;
    }
    .header-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .header-right {
      display: flex;
      align-items: center;
      gap: 0.75rem;
    }
    .header-icons {
      display: flex;
      gap: 0.5rem;
    }
    .header-icon {
      width: 1.7rem;
      height: 1.7rem;
      padding: 0.28rem;
      border: 0;
      border-radius: 4px;
      background: transparent;
      color: inherit;
      cursor: pointer;
      opacity: 0.75;
      transition: opacity 0.2s ease, background 0.2s ease;
    }
    .header-icon svg { display: block; width: 100%; height: 100%; }
    .header-icon:hover { opacity: 1; background: rgba(255, 255, 255, 0.08); }
    .update-banner {
      display: flex; align-items: center; justify-content: space-between; gap: 1rem;
      margin: 0.75rem 0; padding: 0.75rem 1rem; border-radius: 6px;
      background: rgba(40, 167, 69, 0.15); border: 1px solid rgba(40, 167, 69, 0.45);
    }
    .update-detail { opacity: 0.75; font-size: 0.85em; }
    .exec-rule {
      margin: 0.5rem 0; padding: 0.75rem; border-radius: 6px;
      border: 1px solid rgba(128, 128, 128, 0.3);
    }
    .exec-rule-row { display: flex; align-items: center; gap: 0.5rem; }
    .exec-rule-row .form-control { flex: 1 1 0; min-width: 0; }
    .exec-rule-row .exec-idle { flex: 0 0 7rem; }
    .exec-template { font-family: monospace; font-size: 0.85em; }
    .log-status { margin-left: 0.75rem; font-size: 0.85em; opacity: 0.8; }
    .log-panel {
      max-height: 280px; overflow: auto; margin: 0.5rem 0 0;
      padding: 0.75rem; border-radius: 4px;
      background: rgba(0, 0, 0, 0.35);
      font-family: monospace; font-size: 0.8em; white-space: pre-wrap;
    }
    .version-badge {
      background: rgba(0, 123, 255, 0.2);
      color: #007bff;
      padding: 0.25rem 0.5rem;
      border-radius: 4px;
      font-size: 0.85em;
      font-weight: bold;
      cursor: pointer;
      transition: background 0.2s ease;
    }
    .version-badge:hover {
      background: rgba(0, 123, 255, 0.35);
    }
    .status-container {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .status-indicator {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #dc3545;
    }
    .status-indicator.running {
      background: #28a745;
    }
    .connection-count {
      color: #6c757d;
      font-size: 0.9em;
    }
    .button-group {
      display: flex;
      gap: 0.5rem;
    }
    .connection-info {
      background: rgba(0,0,0,0.2);
      padding: 1rem;
      border-radius: 4px;
    }
    .config-example {
      background: rgba(0,0,0,0.3);
      padding: 0.5rem;
      border-radius: 4px;
      font-size: 0.85em;
      overflow-x: auto;
    }
    .ml-2 {
      margin-left: 0.5rem;
    }
    .mb-2 {
      margin-bottom: 0.5rem;
      display: block;
    }
    .save-status {
      padding: 0.5rem;
      background: rgba(40, 167, 69, 0.1);
      border-radius: 4px;
    }
    .about-info {
      background: rgba(0,0,0,0.2);
      padding: 1rem;
      border-radius: 4px;
    }
    .about-links {
      display: flex;
      gap: 1rem;
      flex-wrap: wrap;
      margin-bottom: 0.75rem;
    }
    .about-link {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 1rem;
      background: rgba(0, 123, 255, 0.15);
      border-radius: 4px;
      color: #007bff;
      text-decoration: none;
      transition: all 0.2s ease;
    }
    .about-link:hover {
      background: rgba(0, 123, 255, 0.25);
      text-decoration: none;
    }
    .about-icon {
      font-size: 1.1em;
    }
    .about-credit {
      margin: 0;
      font-size: 0.85em;
      color: #6c757d;
    }
    /* Modal Styles */
    .modal-overlay {
      position: fixed;
      top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(0,0,0,0.6);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 9999;
      backdrop-filter: blur(2px);
    }
    .modal-content {
      background: #1e1e1e; /* Dark theme default */
      background: var(--theme-bg-more-2, #1e1e1e);
      color: var(--body-fg, #fff);
      width: 900px;
      max-width: 95vw;
      height: 600px;
      max-height: 90vh;
      border-radius: 8px;
      display: flex;
      flex-direction: column;
      box-shadow: 0 10px 25px rgba(0,0,0,0.5);
      border: 1px solid rgba(255,255,255,0.1);
    }
    .modal-header {
      padding: 1rem;
      border-bottom: 1px solid rgba(255,255,255,0.1);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .modal-header h4 { margin: 0; }
    .modal-body {
      padding: 0;
      overflow-y: auto;
      flex: 1;
    }
    .session-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.9em;
    }
    .session-table th {
      text-align: left;
      padding: 0.75rem 1rem;
      background: rgba(0,0,0,0.2);
      position: sticky;
      top: 0;
      backdrop-filter: blur(5px);
    }
    .session-table td {
      padding: 0.5rem 1rem;
      border-bottom: 1px solid rgba(255,255,255,0.05);
      vertical-align: middle;
    }
    .session-table tr:hover {
      background: rgba(255,255,255,0.05);
    }
    .badge {
      display: inline-block;
      padding: 0.25em 0.4em;
      font-size: 75%;
      font-weight: 700;
      line-height: 1;
      text-align: center;
      white-space: nowrap;
      vertical-align: baseline;
      border-radius: 0.25rem;
    }
    .badge-info { background-color: #17a2b8; color: white; }
    .badge-success { background-color: #28a745; color: white; }
    .mono { font-family: monospace; opacity: 0.8; }
    .action-btn {
      padding: 2px 8px;
      border-radius: 4px;
      border: 1px solid rgba(255,255,255,0.2);
      background: transparent;
      color: inherit;
      cursor: pointer;
    }
    .action-btn:hover { background: rgba(255,255,255,0.1); }
    .btn-danger-sm { color: #ff6b6b; border-color: #ff6b6b; }
    .btn-danger-sm:hover { background: rgba(220, 53, 69, 0.2); }
    .history-list {
      max-height: 100px;
      overflow-y: auto;
      font-size: 0.85em;
      opacity: 0.7;
      margin: 0;
      padding-left: 1.2em;
    }
    /* Transfer Monitor Styles */
    .transfer-type {
      font-size: 1.2em;
      font-weight: bold;
    }
    .transfer-type.upload { color: #28a745; }
    .transfer-type.download { color: #17a2b8; }
    .progress-bar-container {
      width: 120px;
      height: 18px;
      background: rgba(255,255,255,0.1);
      border-radius: 4px;
      position: relative;
      overflow: hidden;
    }
    .progress-bar-fill {
      height: 100%;
      background: linear-gradient(90deg, #28a745, #5cb85c);
      transition: width 0.3s ease;
    }
    .progress-text {
      position: absolute;
      top: 0; left: 0; right: 0; bottom: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 0.75em;
      font-weight: bold;
    }
    .status-badge {
      display: inline-block;
      padding: 0.2em 0.5em;
      font-size: 0.8em;
      border-radius: 4px;
      font-weight: bold;
    }
    .status-badge.pending { background: #6c757d; color: white; }
    .status-badge.running { background: #17a2b8; color: white; }
    .status-badge.completed { background: #28a745; color: white; }
    .status-badge.failed { background: #dc3545; color: white; }
    .status-badge.cancelled { background: #ffc107; color: black; }
  `]
})
export class McpSettingsTabComponent implements OnInit, OnDestroy {
  version = PLUGIN_VERSION;
  saveMessage = '';
  updateAvailable = false;
  latestVersion = '';
  updateBusy = false;
  updateError = '';
  showLogs = false;
  logText = '';
  logStatus = '';
  private configSub?: Subscription;
  private lastEnvironmentDetectionEnabled = false;
  private lastSftpEnabled = true;
  private lastPort = 3001;
  private lastBindAddress = '127.0.0.1';
  allowedHostnamesText = '';
  execRules: ExecRule[] = [];
  readonly ruleModes = RULE_MODES;
  readonly lineEndings = LINE_ENDINGS;
  readonly templateEscapes = TEMPLATE_ESCAPES;
  newApiKeyName = '';
  newApiKeySecret = '';
  apiKeys = this.getActiveApiKeys();

  constructor(
    public config: ConfigService,
    public mcpService: McpService,
    private logger: McpLoggerService,
    private i18n: McpI18nService,
    private hostApp: HostAppService,
    private hostWindow: HostWindowService,
    private dialogService: DialogService,
    private sftpTools: SFTPToolCategory,
    private pluginUpdate: PluginUpdateService
  ) { }

  async createApiKey(): Promise<void> {
    this.newApiKeySecret = await this.mcpService.createApiKey(this.newApiKeyName);
    this.apiKeys = this.getActiveApiKeys();
    this.newApiKeyName = '';
  }

  async revokeApiKey(id: string): Promise<void> {
    const confirmed = await this.dialogService.showOperationConfirmation(
      this.t('mcp.auth.revoke'),
      this.t('mcp.auth.revokeTarget'),
      this.t('mcp.auth.revokeConfirm')
    );
    if (!confirmed) {
      return;
    }
    await this.mcpService.revokeApiKey(id);
    this.apiKeys = this.getActiveApiKeys();
  }

  private getActiveApiKeys(): ReturnType<McpService['listApiKeys']> {
    return this.mcpService.listApiKeys().filter(key => !key.revokedAt);
  }

  ngOnInit(): void {
    // Ensure timing config exists
    if (!this.config.store.mcp.timing) {
      this.config.store.mcp.timing = {
        pollInterval: 100,
        initialDelay: 0,
        sessionStableChecks: 5,
        sessionPollInterval: 200
      };
    }
    // Ensure sessionTracking config exists
    if (!this.config.store.mcp.sessionTracking) {
      this.config.store.mcp.sessionTracking = {
        useStableIds: true,
        includeProfileInfo: true,
        includePid: true,
        includeCwd: true
      };
    }
    // Ensure backgroundExecution config exists
    if (!this.config.store.mcp.backgroundExecution) {
      this.config.store.mcp.backgroundExecution = {
        enabled: false,  // Default: disabled for safety
        wakeRestoredTabs: false
      };
    }
    if (this.config.store.mcp.backgroundExecution.wakeRestoredTabs === undefined) {
      this.config.store.mcp.backgroundExecution.wakeRestoredTabs = false;
    }
    if (this.config.store.mcp.autoAbortOnTimeout === undefined) {
      this.config.store.mcp.autoAbortOnTimeout = false;
    }
    // Ensure sftp config exists
    if (!this.config.store.mcp.sftp) {
      this.config.store.mcp.sftp = {
        enabled: true,
        maxFileSize: 1024 * 1024,      // 1MB for read
        maxUploadSize: 10 * 1024 * 1024 * 1024,   // 10GB for upload
        maxDownloadSize: 10 * 1024 * 1024 * 1024, // 10GB for download
        timeout: 60000
      };
    }
    // Ensure environmentDetection config exists
    if (!this.config.store.mcp.environmentDetection) {
      this.config.store.mcp.environmentDetection = {
        enabled: false,
        useEnhancedHeuristics: true,
        mode: 'heuristic'
      };
    }
    if (!this.config.store.mcp.authentication) {
      this.config.store.mcp.authentication = { enabled: false, apiKeys: [] };
    }
    const storedRules = this.config.store.mcp.execRules;
    this.execRules = Array.isArray(storedRules) ? storedRules.map((rule: ExecRule) => ({ ...rule })) : [];
    // Ensure new fields exist on existing config
    if (this.config.store.mcp.sftp.maxUploadSize === undefined) {
      this.config.store.mcp.sftp.maxUploadSize = 10 * 1024 * 1024 * 1024;
    }
    if (this.config.store.mcp.sftp.maxDownloadSize === undefined) {
      this.config.store.mcp.sftp.maxDownloadSize = 10 * 1024 * 1024 * 1024;
    }
    if (this.config.store.mcp.pairProgrammingMode.confirmFileOperations === undefined) {
      this.config.store.mcp.pairProgrammingMode.confirmFileOperations = true;
    }
    if (!this.config.store.mcp.bindAddress) {
      this.config.store.mcp.bindAddress = '127.0.0.1';
    }
    if (!Array.isArray(this.config.store.mcp.allowedHostnames)) {
      this.config.store.mcp.allowedHostnames = [];
    }
    this.allowedHostnamesText = this.config.store.mcp.allowedHostnames.join(', ');

    this.lastEnvironmentDetectionEnabled = this.config.store.mcp.environmentDetection.enabled === true;
    this.lastSftpEnabled = this.config.store.mcp.sftp.enabled !== false;
    this.lastPort = this.config.store.mcp.port || 3001;
    this.lastBindAddress = this.config.store.mcp.bindAddress;
    void this.checkForUpdate();
  }

  // ============== Command execution rules (Issue #18) ==============

  addExecRule(): void {
    this.execRules.push({
      id: `rule_${Date.now().toString(36)}`,
      enabled: true,
      match: '',
      mode: 'raw',
      lineEnding: 'auto',
      escape: 'none'
    });
    void this.saveExecRules();
  }

  removeExecRule(index: number): void {
    this.execRules.splice(index, 1);
    void this.saveExecRules();
  }

  async saveExecRules(): Promise<void> {
    this.config.store.mcp.execRules = this.execRules.map(rule => {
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
    await this.config.save();
    this.saveMessage = this.t('mcp.common.saved');
    setTimeout(() => { this.saveMessage = ''; }, 3000);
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

  isWideBind(): boolean {
    const bindAddress = this.config.store.mcp?.bindAddress || '127.0.0.1';
    return bindAddress !== '127.0.0.1';
  }

  saveAllowedHostnames(): void {
    const hostnames = (this.allowedHostnamesText || '')
      .split(/[,\s]+/)
      .map(entry => entry.trim())
      .filter(entry => entry.length > 0);
    this.config.store.mcp.allowedHostnames = hostnames;
    this.allowedHostnamesText = hostnames.join(', ');
    void this.saveConfig();
  }

  async checkForUpdate(): Promise<void> {
    try {
      const info = await this.pluginUpdate.check();
      this.updateAvailable = info.available;
      this.latestVersion = info.latest;
      this.updateError = '';
    } catch (error: any) {
      this.updateError = '';
      this.logger.debug('Plugin update check failed:', error);
    }
  }

  async installUpdate(): Promise<void> {
    if (!this.latestVersion || this.updateBusy) {
      return;
    }
    const confirmed = await this.dialogService.showOperationConfirmation(
      this.t('mcp.update.install'),
      'tabby-mcp-server',
      this.t('mcp.update.confirm', { version: this.latestVersion })
    );
    if (!confirmed) {
      return;
    }
    this.updateBusy = true;
    this.updateError = '';
    try {
      await this.pluginUpdate.install(this.latestVersion);
      this.saveMessage = this.t('mcp.update.restart');
    } catch (error: any) {
      this.updateError = error?.message || String(error);
    } finally {
      this.updateBusy = false;
    }
  }

  ngOnDestroy(): void {
    this.configSub?.unsubscribe();
  }

  /**
   * Translation helper - delegates to i18n service
   */
  t(key: string, params?: Record<string, string | number>): string {
    return this.i18n.t(key, params);
  }

  get isRunning(): boolean {
    return this.mcpService.isServerRunning();
  }

  get activeConnections(): number {
    return this.mcpService.getActiveConnections();
  }

  async toggleServer(): Promise<void> {
    if (this.isRunning) {
      await this.mcpService.stopServer();
    } else {
      await this.mcpService.startServer(this.config.store.mcp.port);
    }
  }

  async restartServer(): Promise<void> {
    await this.mcpService.restartServer();
  }

  viewLogs(): void {
    const entries = this.logger.getLogs();
    this.logText = entries.length
      ? entries.map(entry => {
          const time = entry.timestamp instanceof Date ? entry.timestamp.toISOString() : String(entry.timestamp);
          const context = entry.context !== undefined ? ' ' + JSON.stringify(entry.context) : '';
          return `${time} [${entry.level.toUpperCase()}] ${entry.message}${context}`;
        }).join('\n')
      : this.t('mcp.logging.empty');
    this.showLogs = true;
    console.log('MCP Logs:', this.logger.exportLogs());

    const canOpenConsole = this.hostApp.platform !== Platform.Web;
    if (canOpenConsole) {
      try {
        this.hostWindow.openDevTools();
      } catch {
        // The inline panel below still shows the logs.
      }
    }
    this.logStatus = this.t(canOpenConsole ? 'mcp.logging.consoleOpened' : 'mcp.logging.shownHere');
  }

  exportLogsToFile(): void {
    const logs = this.logger.exportLogs();
    const blob = new Blob([logs], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mcp-logs-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    this.logger.info('Logs exported to JSON file');
  }

  clearLogs(): void {
    this.logger.clearLogs();
    if (this.showLogs) {
      this.logText = this.t('mcp.logging.empty');
    }
  }

  /**
   * Open URL in external browser
   */
  openUrl(url: string): void {
    // Use Electron shell to open external URLs
    if (typeof window !== 'undefined' && (window as any).require) {
      try {
        const { shell } = (window as any).require('electron');
        shell.openExternal(url);
      } catch (e) {
        // Fallback to window.open
        window.open(url, '_blank');
      }
    } else {
      window.open(url, '_blank');
    }
  }

  async saveConfig(): Promise<void> {
    this.config.store.mcp.bindAddress = this.mcpService.getBindAddress();
    if (!Array.isArray(this.config.store.mcp.allowedHostnames)) {
      this.config.store.mcp.allowedHostnames = [];
    }
    const environmentDetectionEnabled = this.config.store.mcp?.environmentDetection?.enabled === true;
    const sftpEnabled = this.config.store.mcp?.sftp?.enabled !== false;
    const endpointChanged =
      (this.config.store.mcp.port || 3001) !== this.lastPort ||
      (this.config.store.mcp.bindAddress || '127.0.0.1') !== this.lastBindAddress;
    const toolVisibilityChanged =
      environmentDetectionEnabled !== this.lastEnvironmentDetectionEnabled ||
      sftpEnabled !== this.lastSftpEnabled;

    await this.config.save();
    this.lastEnvironmentDetectionEnabled = environmentDetectionEnabled;
    this.lastSftpEnabled = sftpEnabled;
    this.lastPort = this.config.store.mcp.port || 3001;
    this.lastBindAddress = this.config.store.mcp.bindAddress || '127.0.0.1';

    if ((toolVisibilityChanged || endpointChanged) && this.isRunning) {
      // Non-blocking dialog: native confirm() breaks keyboard/IME focus (Issue #7)
      const shouldRestart = await this.dialogService.showOperationConfirmation(
        this.t('mcp.server.restart'),
        'MCP',
        this.t(toolVisibilityChanged ? 'mcp.tools.restart.confirm' : 'mcp.config.restart.confirm')
      );
      if (shouldRestart) {
        await this.restartServer();
        this.saveMessage = this.t('mcp.tools.restart.done');
      } else {
        this.saveMessage = this.t('mcp.tools.restart.later');
      }
    } else {
      this.saveMessage = this.t('mcp.common.saved');
    }

    setTimeout(() => { this.saveMessage = ''; }, 3000);
  }

  // ============== Size conversion helpers (MB <-> Bytes) ==============

  getMaxFileSizeMB(): number {
    return Math.round((this.config.store.mcp?.sftp?.maxFileSize || 1048576) / 1048576 * 10) / 10;
  }
  setMaxFileSizeMB(mb: number): void {
    this.config.store.mcp.sftp.maxFileSize = Math.round(mb * 1048576);
    this.saveConfig();
  }

  getMaxUploadSizeMB(): number {
    return Math.round((this.config.store.mcp?.sftp?.maxUploadSize || 10485760) / 1048576 * 10) / 10;
  }
  setMaxUploadSizeMB(mb: number): void {
    this.config.store.mcp.sftp.maxUploadSize = Math.round(mb * 1048576);
    this.saveConfig();
  }

  getMaxDownloadSizeMB(): number {
    return Math.round((this.config.store.mcp?.sftp?.maxDownloadSize || 10485760) / 1048576 * 10) / 10;
  }
  setMaxDownloadSizeMB(mb: number): void {
    this.config.store.mcp.sftp.maxDownloadSize = Math.round(mb * 1048576);
    this.saveConfig();
  }

  getTimeoutSeconds(): number {
    return Math.round((this.config.store.mcp?.sftp?.timeout || 60000) / 1000);
  }
  setTimeoutSeconds(sec: number): void {
    this.config.store.mcp.sftp.timeout = sec * 1000;
    this.saveConfig();
  }

  // ============== Config example ==============

  getConfigExample(apiKey = ''): string {
    const port = this.config.store.mcp?.port || 3001;
    return JSON.stringify({
      mcpServers: {
        'Tabby MCP': {
          type: 'streamable_http',
          url: this.getMcpUrl(),
          ...(this.isAuthenticationRequired() ? { headers: { Authorization: `Bearer ${apiKey || '<paste your API key here>'}` } } : {})
        }
      }
    }, null, 2);
  }

  copyConfig(): void {
    void this.copyText(this.getConfigExample());
    this.logger.info('Config copied to clipboard');
  }

  async copyApiKey(): Promise<void> {
    if (this.newApiKeySecret) {
      await this.copyText(this.newApiKeySecret);
      this.logger.info('API key copied to clipboard');
    }
  }

  copyAuthenticatedConfig(): void {
    void this.copyText(this.getConfigExample(this.newApiKeySecret));
  }

  clearNewApiKey(): void {
    this.newApiKeySecret = '';
  }

  getMcpUrl(): string { return `http://${this.mcpService.getAdvertisedHost()}:${this.config.store.mcp?.port || 3001}/mcp`; }
  isAuthenticationRequired(): boolean {
    return this.isWideBind() || this.config.store.mcp?.authentication?.enabled === true;
  }
  getSseUrl(): string { return `http://${this.mcpService.getAdvertisedHost()}:${this.config.store.mcp?.port || 3001}/sse`; }
  getHealthUrl(): string { return `http://${this.mcpService.getAdvertisedHost()}:${this.config.store.mcp?.port || 3001}/health`; }
  async copyText(value: string): Promise<void> { if (value) await navigator.clipboard.writeText(value); }

  // ============== Connection Monitor ==============

  showMonitor = false;
  sessions: any[] = [];

  get now(): number { return Date.now(); }

  openMonitor(): void {
    this.refreshSessions();
    this.showMonitor = true;
  }

  closeMonitor(): void {
    this.showMonitor = false;
  }

  refreshSessions(): void {
    this.sessions = this.mcpService.getSessions();
  }

  async closeSession(sessionId: string): Promise<void> {
    // Non-blocking dialog with a proper i18n key (was a raw English sentence passed as key)
    const confirmed = await this.dialogService.showOperationConfirmation(
      this.t('mcp.monitor.disconnect'),
      'MCP',
      this.t('mcp.monitor.disconnect.confirm')
    );
    if (confirmed) {
      await this.mcpService.closeSession(sessionId);
      this.refreshSessions();
    }
  }

  formatDuration(ms: number): string {
    const s = Math.floor(ms / 1000);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${s % 60}s`;
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }

  formatTime(ms: number): string {
    return new Date(ms).toLocaleTimeString();
  }

  // ============== Transfer Monitor ==============

  showTransferMonitor = false;
  transfers: any[] = [];
  private transferSub?: Subscription;

  openTransferMonitor(): void {
    this.refreshTransfers();
    // Subscribe to real-time updates
    this.transferSub = this.sftpTools.transferTasks$.subscribe(tasks => {
      this.transfers = tasks;
    });
    this.showTransferMonitor = true;
  }

  closeTransferMonitor(): void {
    this.showTransferMonitor = false;
    this.transferSub?.unsubscribe();
  }

  refreshTransfers(): void {
    this.transfers = this.sftpTools.getTransfers();
  }

  cancelTransfer(transferId: string): void {
    this.sftpTools.cancelTransferById(transferId);
    this.refreshTransfers();
  }

  clearCompletedTransfers(): void {
    this.sftpTools.clearCompletedTransfers();
    this.refreshTransfers();
  }

  getFileName(filePath: string): string {
    return filePath.split('/').pop() || filePath;
  }

  formatBytes(bytes: number): string {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }
}
