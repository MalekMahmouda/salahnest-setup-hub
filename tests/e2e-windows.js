'use strict';
// Real-Windows discovery check (GitHub windows-latest runner). Creates a real fake
// install on disk plus real Uninstall registry entries, then runs the production
// discovery against the real reg.exe and PowerShell. No mocks: this validates the
// exact code path that reported "Unknown" versions and stalled startup on a real PC.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { HubRuntime, parseNumericVersion } = require('../main/runtime');

if (process.platform !== 'win32') {
  console.log('e2e-windows: skipped (not Windows)');
  process.exit(0);
}

const UNINSTALL_ROOT = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
const KEY_SALAH = `${UNINSTALL_ROOT}\\HubE2ESalahNest`;
const KEY_DHIKR = `${UNINSTALL_ROOT}\\HubE2EDhikrCapsule`;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-e2e-'));
const salahExe = path.join(root, 'Programs', 'SalahNest', 'SalahNest.exe');
const wpfExe = path.join(root, 'Programs', 'Dhikr Capsule WPF', 'DhikrCapsule.exe');
const psHost = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function regAdd(key, values) {
  execFileSync('reg.exe', ['add', key, '/f'], { stdio: 'ignore' });
  for (const [name, data] of Object.entries(values)) {
    execFileSync('reg.exe', ['add', key, '/v', name, '/t', 'REG_SZ', '/d', data, '/f'], { stdio: 'ignore' });
  }
}
function regDelete(key) {
  try { execFileSync('reg.exe', ['delete', key, '/f'], { stdio: 'ignore' }); } catch { }
}

(async () => {
  fs.mkdirSync(path.dirname(salahExe), { recursive: true });
  fs.mkdirSync(path.dirname(wpfExe), { recursive: true });
  fs.copyFileSync(psHost, salahExe); // a real PE carrying a real version resource
  fs.copyFileSync(psHost, wpfExe);
  try {
    // Entry with DisplayVersion, exactly like the electron-builder SalahNest installer writes.
    regAdd(KEY_SALAH, {
      DisplayName: 'SalahNest 9.9.9',
      DisplayVersion: '9.9.9',
      DisplayIcon: `${salahExe},0`
    });
    // Entry without DisplayVersion: the exe's own version resource must be used.
    regAdd(KEY_DHIKR, {
      DisplayName: 'Dhikr Capsule WPF 8.8.8',
      DisplayIcon: wpfExe,
      InstallLocation: path.dirname(wpfExe)
    });

    const startedAt = Date.now();
    const runtime = new HubRuntime({
      settingsDirectory: path.join(root, 'hub-settings'),
      resourcesPath: root,
      hubInstallDirectory: path.join(root, 'hub-itself')
    });
    const apps = await runtime.discoverApps(path.join(root, 'Programs'));
    const elapsed = Date.now() - startedAt;

    const salah = apps.find(a => a.Kind === 'SalahNest');
    const dhikr = apps.find(a => a.Kind === 'DhikrCapsuleWpf');
    assert.equal(salah.IsInstalled, true, 'SalahNest should be detected');
    assert.equal(salah.Version, '9.9.9', 'SalahNest version should come from the registry DisplayVersion');
    assert.equal(dhikr.IsInstalled, true, 'Dhikr Capsule should be detected');
    assert.notEqual(dhikr.Version, 'unknown', 'Dhikr Capsule version should come from the exe version resource');
    assert.ok(parseNumericVersion(dhikr.Version), `exe-derived version should parse, got: ${dhikr.Version}`);
    assert.ok(elapsed < 60000, `discovery took too long: ${elapsed}ms`);
    console.log(`e2e-windows: discovery OK in ${elapsed}ms (SalahNest ${salah.Version}, Dhikr Capsule ${dhikr.Version})`);
  } finally {
    regDelete(KEY_SALAH);
    regDelete(KEY_DHIKR);
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
