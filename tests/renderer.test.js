'use strict';
// Renderer honesty checks: the summary must never claim "Everything is up to date"
// while an installed app's version is unknown, and discovery-in-progress must show
// as detecting, never as "Not installed".
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const rendererDir = path.join(__dirname, '..', 'renderer');
const html = fs.readFileSync(path.join(rendererDir, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8');

const release = (kind, version) => ({
  Kind: kind, Version: version, Tag: `v${version}`, AssetName: `${kind}-Setup-${version}.exe`,
  DownloadUrl: 'https://example.invalid/x', Sha256: 'a'.repeat(64), IsPrerelease: false,
  ReleaseUrl: 'https://example.invalid/r', Notes: '', Size: 100, PublishedAt: Date.parse('2026-12-15T00:00:00Z')
});
const info = (kind, version) => ({ Kind: kind, Release: release(kind, version), Error: null, CheckedAt: new Date().toISOString(), ReleasePage: 'https://example.invalid' });

async function boot(stateData, releases) {
  const dom = new JSDOM(html, { url: 'https://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  window.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
  window.hub = {
    getState: async () => stateData,
    getReleases: async () => releases,
    refresh: async () => stateData,
    saveSettings: async s => ({ ...stateData, settings: s }),
    onProgress: () => () => { },
    onReleases: () => () => { },
    onStateUpdated: () => () => { },
    browseFolder: async () => null,
    checkUpdates: async () => ({}),
    openRelease: async () => { },
    openFolder: async () => { },
    openApp: async () => { },
    installLatest: async () => stateData,
    openRetainedInstaller: async () => true,
    openRetainedInstallerFolder: async () => true,
    quit: async () => { }
  };
  window.eval(appJs);
  await new Promise(resolve => setTimeout(resolve, 50));
  return window;
}

const baseSettings = { Language: 'English', Theme: 'System', Density: 'Comfortable', UpdateCheckMode: 'Automatically' };
const stateWith = (apps, extra = {}) => ({
  settings: baseSettings, apps, version: '2.0.1', productName: 'Hub', reviewMode: false,
  defaultInstallFolder: 'C:\\\\Programs', releasePages: {}, platform: 'win32', ...extra
});
const appAt = (kind, version) => ({ Kind: kind, DisplayName: kind, ExecutablePath: `C:\\\\Apps\\\\${kind}\\\\app.exe`, Version: version, IsInstalled: true });

(async () => {
  // Unknown installed versions must produce an honest warning, not "up to date".
  let win = await boot(
    stateWith([appAt('SalahNest', 'unknown'), appAt('DhikrCapsuleWpf', 'unknown')]),
    { SalahNest: info('SalahNest', '1.8.1'), DhikrCapsuleWpf: info('DhikrCapsuleWpf', '1.4.0') });
  assert.equal(win.document.getElementById('summaryTitle').textContent, 'Could not confirm installed versions');
  assert.equal(win.document.querySelector('.card[data-kind="SalahNest"] .pill').textContent.trim(), 'Installed (version unknown)');
  assert.ok(win.document.getElementById('summaryDot').className.includes('warn'));
  assert.ok(!win.document.querySelector('.card button[data-action="install"]'));
  win.close();

  // A known installed version with a failed release check cannot certify that app as current.
  win = await boot(
    stateWith([appAt('SalahNest', '1.8.1'), appAt('DhikrCapsuleWpf', '1.4.0')]),
    { SalahNest: info('SalahNest', '1.8.1'), DhikrCapsuleWpf: { Release: null, Error: 'Offline' } });
  assert.equal(win.document.getElementById('summaryTitle').textContent, 'Could not verify all updates');
  win.close();

  // Discovery still running: detecting state, skeleton installed fact, no false "Not installed".
  win = await boot(stateWith([], { discoveryPending: true }), null);
  assert.equal(win.document.getElementById('summaryTitle').textContent, 'Detecting installed apps…');
  assert.equal(win.document.querySelector('.card[data-kind="SalahNest"] .pill').textContent.trim(), 'Detecting');
  assert.ok(win.document.querySelector('.card[data-kind="SalahNest"] .fact .skeleton'));
  win.close();

  // Known, current versions still earn "Everything is up to date".
  win = await boot(
    stateWith([appAt('SalahNest', '1.8.1'), appAt('DhikrCapsuleWpf', '1.4.0')]),
    { SalahNest: info('SalahNest', '1.8.1'), DhikrCapsuleWpf: info('DhikrCapsuleWpf', '1.4.0') });
  assert.equal(win.document.getElementById('summaryTitle').textContent, 'Everything is up to date');
  win.close();

  // Known older version still offers the update (no regression of the normal path).
  win = await boot(
    stateWith([appAt('SalahNest', '1.8.0'), appAt('DhikrCapsuleWpf', '1.4.0')]),
    { SalahNest: info('SalahNest', '1.8.1'), DhikrCapsuleWpf: info('DhikrCapsuleWpf', '1.4.0') });
  assert.equal(win.document.getElementById('summaryTitle').textContent, '1 update available');
  assert.equal(win.document.querySelector('.card[data-kind="SalahNest"] .pill').textContent.trim(), 'Update available');
  win.close();

  console.log('renderer tests passed');
})().catch(e => { console.error(e); process.exit(1); });
