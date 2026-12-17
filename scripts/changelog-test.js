#!/usr/bin/env node
// Release notes shown in Settings → MCP → Release notes: CHANGELOG.md parsing,
// version ordering and the escaping Markdown renderer.

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
require.extensions['.ts'] = (module, filename) => {
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
        fileName: filename
    }).outputText;
    module._compile(output, filename);
};

const {
    parseChangelog, parseReadmeChangelog, mergeLocalized, compareVersions, entriesBetween, renderChangelogMarkdown
} = require(path.join(root, 'src/utils/changelog.ts'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the bundled CHANGELOG has an entry for the package version', () => {
    const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    const entries = parseChangelog(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'));
    assert.ok(entries.length > 5, 'CHANGELOG.md should parse into entries');
    const entry = entries.find(item => item.version === version);
    assert.ok(entry, `CHANGELOG.md needs a "## [${version}]" entry`);
    assert.ok(entry.body.length > 0, `CHANGELOG entry for ${version} is empty`);
    for (const item of entries) {
        assert.match(item.version, /^\d+\.\d+\.\d+(-[\w.]+)?$/, `Unexpected changelog version: ${item.version}`);
    }
});

test('both READMEs carry notes for the package version (Chinese release notes come from README_CN)', () => {
    const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    for (const file of ['README.md', 'README_CN.md']) {
        const entries = parseReadmeChangelog(fs.readFileSync(path.join(root, file), 'utf8'));
        assert.ok(entries.length > 3, `${file} changelog should parse`);
        const entry = entries.find(item => item.version === version);
        assert.ok(entry && entry.body, `${file} needs a "### v${version} (date)" changelog entry`);
        assert.equal(/(^|\n)-{3,}\s*$/.test(entry.body), false, 'section separators must not leak into notes');
    }
});

test('localized notes replace English per version and fall back otherwise', () => {
    const english = [{ version: '1.2.0', date: 'd', body: 'en 1.2' }, { version: '1.1.0', date: 'd', body: 'en 1.1' }];
    const zh = parseReadmeChangelog('# x\n## 📝 更新日志\n\n### v1.2.0 (2026-01-02) — 预发布\n\n中文 1.2\n\n---\n\n## 🤝 贡献\n### v9.9.9 (2026-01-01)\nignored');
    assert.deepEqual(zh.map(e => [e.version, e.body]), [['1.2.0', '中文 1.2']]);
    assert.deepEqual(mergeLocalized(english, zh).map(e => e.body), ['中文 1.2', 'en 1.1']);
});

test('version ordering follows semver prereleases', () => {
    const ordered = ['1.8.0', '1.9.0-rc.1', '1.9.0-rc.2', '1.9.0-rc.10', '1.9.0', '1.10.0-rc.1', '1.10.0'];
    for (let i = 0; i < ordered.length - 1; i++) {
        assert.equal(compareVersions(ordered[i], ordered[i + 1]), -1, `${ordered[i]} < ${ordered[i + 1]}`);
        assert.equal(compareVersions(ordered[i + 1], ordered[i]), 1, `${ordered[i + 1]} > ${ordered[i]}`);
    }
    assert.equal(compareVersions('v1.9.0', '1.9.0'), 0);
});

test('entries between two versions, newest first', () => {
    const entries = parseChangelog([
        '# Changelog', '',
        '## [1.10.0] - 2026-12-20', 'ten',
        '## [1.10.0-rc.1] - 2026-12-18', 'rc',
        '## [1.9.0] - 2026-12-09', 'nine',
        '## [1.8.0] - 2026-11-20', 'eight'
    ].join('\n'));
    assert.deepEqual(entries.map(e => [e.version, e.date, e.body]), [
        ['1.10.0', '2026-12-20', 'ten'], ['1.10.0-rc.1', '2026-12-18', 'rc'],
        ['1.9.0', '2026-12-09', 'nine'], ['1.8.0', '2026-11-20', 'eight']
    ]);
    assert.deepEqual(entriesBetween(entries, '1.9.0', '1.10.0').map(e => e.version), ['1.10.0', '1.10.0-rc.1']);
    assert.deepEqual(entriesBetween(entries, '1.8.0', '1.9.0').map(e => e.version), ['1.9.0']);
});

test('markdown renderer escapes HTML and keeps only http(s) links', () => {
    const html = renderChangelogMarkdown([
        '> ⚠️ **Prerelease.** <script>alert(1)</script>',
        '',
        '### ✨ Added',
        '- **Bold** with `<code>` and [PR #21](https://github.com/x/y/pull/21)',
        '  - nested [bad](javascript:alert(1))',
        '    continued line',
        '- second',
        '',
        'Paragraph <img src=x onerror=alert(1)>'
    ].join('\n'));
    assert.equal(html.includes('<script>'), false);
    assert.equal(html.includes('<img'), false);
    assert.equal(html.includes('href="javascript'), false);
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('<blockquote>⚠️ <strong>Prerelease.</strong>'));
    assert.ok(html.includes('<h5>✨ Added</h5>'));
    assert.ok(html.includes('<code>&lt;code&gt;</code>'));
    assert.ok(html.includes('<a href="https://github.com/x/y/pull/21">PR #21</a>'));
    assert.equal(
        html.replace(/<blockquote>.*?<\/blockquote><h5>.*?<\/h5>/, '').replace(/<p>.*<\/p>$/, ''),
        '<ul><li><strong>Bold</strong> with <code>&lt;code&gt;</code> and <a href="https://github.com/x/y/pull/21">PR #21</a>' +
        '<ul><li>nested [bad](javascript:alert(1)) continued line</li></ul></li><li>second</li></ul>'
    );
});

test('every CHANGELOG entry renders to balanced lists', () => {
    const entries = parseChangelog(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'));
    for (const entry of entries) {
        const html = renderChangelogMarkdown(entry.body);
        const open = (html.match(/<ul>/g) || []).length;
        const close = (html.match(/<\/ul>/g) || []).length;
        assert.equal(open, close, `Unbalanced lists in ${entry.version}`);
        assert.equal((html.match(/<li>/g) || []).length, (html.match(/<\/li>/g) || []).length, `Unbalanced items in ${entry.version}`);
    }
});

let failed = 0;
for (const [name, fn] of tests) {
    try {
        fn();
        process.stdout.write(`✓ ${name}\n`);
    } catch (error) {
        failed++;
        process.stdout.write(`✗ ${name}\n  ${error && error.stack || error}\n`);
    }
}
if (failed) {
    process.stdout.write(`${failed} of ${tests.length} changelog checks failed.\n`);
    process.exit(1);
}
process.stdout.write(`All ${tests.length} changelog checks passed.\n`);
