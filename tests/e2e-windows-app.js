'use strict';
// Real-Windows app-launch check (GitHub windows-latest runner). Starts the actual
// app (main + preload + renderer, no mocks) with a fake installed SalahNest on
// disk and in the registry, then proves:
//   1. the window stays responsive from the first paint onward (the reported
//      "Not Responding" freeze must not come back), and
//   2. the installed app shows its real version, never a guessed one.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

if (process.platform !== 'win32') {
  console.log('e2e-windows-app: skipped (not Windows)');
  process.exit(0);
}

const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\HubE2ESalahNest';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-e2e-app-'));
const salahExe = path.join(root, 'Programs', 'SalahNest', 'SalahNest.exe');
const psHost = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// The app's settings live under LOCALAPPDATA; redirect it so the runner's real
// settings and installed apps stay untouched.
process.env.LOCALAPPDATA = path.join(root, 'LocalAppData');
const settingsDir = path.join(process.env.LOCALAPPDATA, 'SalahNest Setup Hub Native Candidate');
fs.mkdirSync(settingsDir, { recursive: true });
fs.writeFileSync(path.join(settingsDir, 'settings.json'), JSON.stringify({ Language: 'English', UpdateCheckMode: 'ManualOnly', KeepInTray: false }));

// Set up the fake install BEFORE the app starts, so the first discovery sees it.
fs.mkdirSync(path.dirname(salahExe), { recursive: true });
fs.copyFileSync(psHost, salahExe); // a real PE carrying a real version resource
execFileSync('reg.exe', ['add', UNINSTALL_KEY, '/f'], { stdio: 'ignore' });
for (const [name, data] of Object.entries({
  DisplayName: 'SalahNest 9.9.9',
  DisplayVersion: '9.9.9',
  DisplayIcon: `${salahExe},0`
})) {
  execFileSync('reg.exe', ['add', UNINSTALL_KEY, '/v', name, '/t', 'REG_SZ', '/d', data, '/f'], { stdio: 'ignore' });
}
function cleanup() {
  try { execFileSync('reg.exe', ['delete', UNINSTALL_KEY, '/f'], { stdio: 'ignore' }); } catch { }
}

const { app, BrowserWindow } = require('electron');
require('../main/main.js');

app.whenReady().then(async () => {
  try {
    let win = null;
    for (let i = 0; i < 30 && !win; i += 1) {
      win = BrowserWindow.getAllWindows()[0] || null;
      if (!win) await new Promise(r => setTimeout(r, 500));
    }
    assert.ok(win, 'main window should exist');
    win.show();
    const launchedAt = Date.now();

    // Responsiveness probe: the renderer must answer JS within 3 seconds, every
    // second, for the whole startup window. A frozen main process fails this.
    let lastDom = null;
    let discoveryDone = false;
    for (let i = 0; i < 90 && !discoveryDone; i += 1) {
      const probe = Date.now();
      lastDom = await Promise.race([
        win.webContents.executeJavaScript(`JSON.stringify({
          summary: document.getElementById('summaryTitle')?.textContent || '',
          pill: document.querySelector('.card[data-kind="SalahNest"] .pill')?.textContent.trim() || '',
          installed: [...document.querySelectorAll('.card[data-kind="SalahNest"] .fact dd')].map(e => e.textContent.trim())[0] || '',
          cards: document.querySelectorAll('.card').length
        })`),
        new Promise((_, reject) => setTimeout(() => reject(new Error('renderer unresponsive')), 3000))
      ]);
      const lag = Date.now() - probe;
      assert.ok(lag < 3000, `window unresponsive during startup (${lag}ms to answer)`);
      const parsed = JSON.parse(lastDom);
      discoveryDone = parsed.installed.startsWith('v') || parsed.installed === 'Unknown';
      if (!discoveryDone) await new Promise(r => setTimeout(r, 1000));
    }
    const dom = JSON.parse(lastDom);
    assert.ok(discoveryDone, 'discovery should finish during startup');
    assert.equal(dom.cards, 2, 'both app cards should render');
    assert.equal(dom.installed, 'v9.9.9', `installed version should come from the registry, got: ${dom.installed}`);
    assert.notEqual(dom.pill, 'Installed (version unknown)', 'version must not be unknown when the registry provides it');
    console.log(`e2e-windows-app: responsive startup, 2 cards, SalahNest installed ${dom.installed}, summary "${dom.summary}" (${Date.now() - launchedAt}ms)`);

    if (process.env.HUB_SHOT) {
      const img = await win.webContents.capturePage();
      fs.writeFileSync(process.env.HUB_SHOT, img.toPNG());
    }
    cleanup();
    app.exit(0);
  } catch (e) {
    cleanup();
    console.error(e);
    app.exit(1);
  }
});
