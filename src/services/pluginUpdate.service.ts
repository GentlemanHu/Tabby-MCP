import { Injectable } from '@angular/core';
import { ConfigService, PlatformService } from 'tabby-core';
import { PLUGIN_VERSION } from '../version';
import { compareVersions } from '../utils/changelog';

export interface PluginUpdateInfo {
    current: string;
    latest: string;
    available: boolean;
}

/**
 * Detects a newer tabby-mcp-server on npm and installs it through the same
 * PlatformService.installPlugin path Tabby's built-in plugin manager uses.
 */
@Injectable({ providedIn: 'root' })
export class PluginUpdateService {
    readonly packageName = 'tabby-mcp-server';

    constructor(
        private platform: PlatformService,
        private config: ConfigService
    ) { }

    async check(): Promise<PluginUpdateInfo> {
        const current = PLUGIN_VERSION;
        const response = await fetch(`https://registry.npmjs.org/${this.packageName}/latest`);
        if (!response.ok) {
            throw new Error(`npm registry returned ${response.status}`);
        }
        const body = await response.json();
        const latest = String(body?.version || '');
        if (!/^\d+\.\d+\.\d+/.test(latest)) {
            throw new Error('npm registry returned an invalid version');
        }
        return {
            current,
            latest,
            available: this.isNewer(latest, current)
        };
    }

    /** Versions published on npm (newest first) and the `latest` tag. */
    async listVersions(): Promise<{ versions: string[]; latest: string }> {
        const response = await this.fetchWithTimeout(`https://registry.npmjs.org/${this.packageName}`, {
            headers: { Accept: 'application/vnd.npm.install-v1+json' }
        });
        if (!response.ok) {
            throw new Error(`npm registry returned ${response.status}`);
        }
        const body = await response.json();
        const versions = Object.keys(body?.versions || {})
            .filter(version => /^\d+\.\d+\.\d+[\w.-]*$/.test(version))
            .sort((a, b) => compareVersions(b, a));
        return { versions, latest: String(body?.['dist-tags']?.latest || versions[0] || '') };
    }

    /** A documentation file (CHANGELOG.md, README_CN.md) as published with the release tag of `version`. */
    async fetchChangelog(version: string, file: 'CHANGELOG.md' | 'README_CN.md' = 'CHANGELOG.md'): Promise<string> {
        if (!/^\d+\.\d+\.\d+[\w.-]*$/.test(version)) {
            throw new Error(`Invalid version: ${version}`);
        }
        const response = await this.fetchWithTimeout(
            `https://raw.githubusercontent.com/GentlemanHu/Tabby-MCP/v${version}/${file}`
        );
        if (!response.ok) {
            throw new Error(`GitHub returned ${response.status}`);
        }
        return response.text();
    }

    private async fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            return await fetch(url, { ...init, signal: controller.signal });
        } finally {
            clearTimeout(timer);
        }
    }

    /** Same install + restart request the Plugins settings tab performs. */
    async install(version: string): Promise<void> {
        if (!/^\d+\.\d+\.\d+/.test(version)) {
            throw new Error(`Refusing to install invalid version: ${version}`);
        }
        await this.platform.installPlugin(this.packageName, version);
        this.config.requestRestart();
    }

    private isNewer(remote: string, local: string): boolean {
        const parse = (value: string) => value.replace(/^v/, '').split('-')[0].split('.').map(part => parseInt(part, 10) || 0);
        const next = parse(remote);
        const current = parse(local);
        for (let index = 0; index < 3; index++) {
            const left = next[index] || 0;
            const right = current[index] || 0;
            if (left !== right) {
                return left > right;
            }
        }
        // Same numbers: a stable release supersedes an installed prerelease (1.9.0 > 1.9.0-rc.1)
        return !remote.includes('-') && local.includes('-');
    }
}
