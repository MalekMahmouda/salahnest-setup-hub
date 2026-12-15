'use strict';
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { HubRuntime, compareVersions, parseUninstallScanText } = require('../main/runtime');

const sha = c => c.repeat(64);
function fakeFetch(map) {
  return async url => {
    const hit = map[url];
    if (!hit) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    return { ok: true, status: 200, json: async () => hit, text: async () => (typeof hit === 'string' ? hit : '') };
  };
}
const SN = 'https://api.github.com/repos/MalekMahmouda/salahnest/releases?per_page=100';
const DC = 'https://api.github.com/repos/MalekMahmouda/dhikr-capsule/releases?per_page=100';
const asset = (name, extra = {}) => ({ name, size: 100, browser_download_url: `https://dl/${name}`, ...extra });
const make = map => new HubRuntime({ fetchImpl: fakeFetch(map), settingsDirectory: path.join(os.tmpdir(), 'hub-test'), resourcesPath: os.tmpdir() });

(async () => {
  // Tag 1.13.0 carries installer 1.8.0 (digest from GitHub).
  let rt = make({ [SN]: [
    { tag_name: 'v1.13.0', published_at: '2026-12-06T08:00:00Z', assets: [asset('SalahNest-Android-1.13.0.apk'), asset('SalahNest-Setup-1.8.0.exe', { digest: `sha256:${sha('a')}` })] },
    { tag_name: 'v1.12.0', prerelease: true, assets: [asset('SalahNest-Android-1.12.0.apk')] },
    { tag_name: 'v1.6.8', assets: [asset('SalahNest-Setup-1.6.8.exe', { digest: `sha256:${sha('b')}` })] }
  ] });
  let r = await rt.findLatestReleaseAsync('SalahNest', false);
  assert.equal(r.Version, '1.8.0'); assert.equal(r.Tag, 'v1.13.0'); assert.equal(r.Sha256, sha('a'));
  assert.equal(rt._isNewer(r, '1.8.0'), false); assert.equal(rt._isNewer(r, '1.7.0'), true);

  // Digest from SHA256SUMS file when the API has no digest.
  rt = make({
    [SN]: [{ tag_name: 'v2.0.0', assets: [asset('SalahNest-Setup-2.0.0.exe'), asset('SHA256SUMS-windows.txt')] }],
    'https://dl/SHA256SUMS-windows.txt': `${sha('c')} *SalahNest-Setup-2.0.0.exe\n`
  });
  r = await rt.findLatestReleaseAsync('SalahNest', false);
  assert.equal(r.Sha256, sha('c'));

  // Dhikr Capsule: newest by version, sidecar digest, prerelease/review builds ignored.
  rt = make({
    [DC]: [
      { tag_name: 'v2026.11.18-review', prerelease: true, assets: [asset('Dhikr-Capsule-Fresh-Review-Setup.exe', { digest: `sha256:${sha('d')}` })] },
      { tag_name: 'v1.3.1', assets: [asset('Dhikr-Capsule-WPF-Setup-1.3.1.exe', { digest: `sha256:${sha('e')}` })] },
      { tag_name: 'v1.3.2', assets: [asset('Dhikr-Capsule-WPF-Setup-1.3.2.exe'), asset('Dhikr-Capsule-WPF-Setup-1.3.2.exe.sha256')] }
    ],
    'https://dl/Dhikr-Capsule-WPF-Setup-1.3.2.exe.sha256': `${sha('f')}  Dhikr-Capsule-WPF-Setup-1.3.2.exe`
  });
  r = await rt.findLatestReleaseAsync('DhikrCapsuleWpf', true);
  assert.equal(r.Version, '1.3.2'); assert.equal(r.Sha256, sha('f'));

  // Releases without a verifiable hash are skipped, never installed unverified.
  rt = make({ [SN]: [{ tag_name: 'v3.0.0', assets: [asset('SalahNest-Setup-3.0.0.exe')] }] });
  assert.equal(await rt.findLatestReleaseAsync('SalahNest', false), null);

  // getLatestInfo never throws, reports per-app errors, and serves stale cache on failure.
  rt = make({});
  let info = await rt.getLatestInfo('SalahNest', false, true);
  assert.ok(info.Error && !info.Release);
  const infos = await rt.getAllLatestInfo(false, true);
  assert.deepEqual(Object.keys(infos).sort(), ['DhikrCapsuleWpf', 'SalahNest']);

  // computeUpdates
  rt = make({});
  const ups = rt.computeUpdates(
    [{ Kind: 'SalahNest', ExecutablePath: 'x', Version: '1.7.0' }, { Kind: 'DhikrCapsuleWpf', ExecutablePath: 'y', Version: '1.3.2' }],
    { SalahNest: { Release: { Kind: 'SalahNest', Version: '1.8.0', Tag: 'v1.13.0' } }, DhikrCapsuleWpf: { Release: { Kind: 'DhikrCapsuleWpf', Version: '1.3.2', Tag: 'v1.3.2' } } });
  assert.equal(ups.length, 1); assert.equal(ups[0].Kind, 'SalahNest');
  assert.equal(compareVersions('1.10.0', '1.9.0'), 1);

  // Settings round trip keeps old files valid and stores the new fields.
  const s = rt.saveSettings({ ...rt.loadSettings(), Theme: 'Dark', Density: 'Compact' });
  assert.equal(rt.loadSettings().Theme, 'Dark'); assert.equal(s.Density, 'Compact');

  // ---- Installed-app discovery ----
  // A fake on-disk install: exe files under a temp LOCALAPPDATA.
  const probeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-probe-'));
  process.env.LOCALAPPDATA = probeRoot;
  const salahDir = path.join(probeRoot, 'Programs', 'SalahNest');
  const wpfDir = path.join(probeRoot, 'Programs', 'Dhikr Capsule WPF');
  fs.mkdirSync(salahDir, { recursive: true });
  fs.mkdirSync(wpfDir, { recursive: true });
  const salahExe = path.join(salahDir, 'SalahNest.exe');
  const wpfExe = path.join(wpfDir, 'DhikrCapsule.exe');
  fs.writeFileSync(salahExe, 'MZ');
  fs.writeFileSync(wpfExe, 'MZ');

  // Realistic `reg query <uninstall-root> /s` transcript, as reg.exe prints it,
  // pointing at the fake installs exactly like the real electron-builder / NSIS
  // installers do (DisplayName with version, DisplayIcon = the app exe).
  const regTranscript = '\r\n' +
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\com.malek.prayertimes\r\n' +
    '    DisplayName    REG_SZ    SalahNest 1.8.0\r\n' +
    `    DisplayVersion    REG_SZ    1.8.0\r\n` +
    `    DisplayIcon    REG_SZ    ${salahExe},0\r\n` +
    `    UninstallString    REG_SZ    "${salahDir}\\Uninstall SalahNest.exe" /currentuser\r\n` +
    '\r\n' +
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Dhikr Capsule WPF\r\n' +
    '    DisplayName    REG_SZ    Dhikr Capsule WPF 1.4.0\r\n' +
    '    DisplayVersion    REG_SZ    1.4.0\r\n' +
    `    InstallLocation    REG_SZ    ${wpfDir}\r\n` +
    `    DisplayIcon    REG_SZ    ${wpfExe}\r\n` +
    '\r\n' +
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SomeOtherApp\r\n' +
    '    DisplayName    REG_SZ    Unrelated Tool\r\n';
  const parsed = parseUninstallScanText(regTranscript);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].DisplayName, 'SalahNest 1.8.0');
  assert.equal(parsed[0].DisplayIcon, `${salahExe},0`);
  assert.equal(parsed[1].DisplayVersion, '1.4.0');

  const discoveryRuntime = (entries, versionByExe = {}) => new HubRuntime({
    fetchImpl: fakeFetch({}),
    settingsDirectory: path.join(probeRoot, 'hub-settings'),
    resourcesPath: probeRoot,
    scanUninstallEntries: async () => entries,
    registryQuery: async () => '',
    readExeVersion: async exe => versionByExe[path.resolve(exe).toLowerCase()] || ''
  });

  // 1) Registry entry with DisplayVersion: version comes from the registry.
  let disc = await discoveryRuntime(parsed).discoverApps(path.join(probeRoot, 'Programs'));
  assert.equal(disc[0].IsInstalled, true);
  assert.equal(disc[0].Version, '1.8.0');
  assert.equal(disc[1].Version, '1.4.0');

  // 2) Entry without DisplayVersion (or a killed scan that returned partial data):
  //    the version is read from the exe's own version resource instead.
  const noVersionEntries = parsed.map(e => ({ ...e, DisplayVersion: '' }));
  disc = await discoveryRuntime(noVersionEntries, {
    [salahExe.toLowerCase()]: '1.8.0',
    [wpfExe.toLowerCase()]: '1.4.0.0'
  }).discoverApps(path.join(probeRoot, 'Programs'));
  assert.equal(disc[0].Version, '1.8.0');
  assert.equal(disc[1].Version, '1.4.0.0');

  // 3) The registry scan failed outright (reg.exe killed on timeout): the apps are
  //    still found via the exe fallback paths, with versions from the exe files.
  disc = await discoveryRuntime([], {
    [salahExe.toLowerCase()]: '1.8.0',
    [wpfExe.toLowerCase()]: '1.4.0'
  }).discoverApps(path.join(probeRoot, 'Programs'));
  assert.equal(disc[0].IsInstalled, true);
  assert.equal(disc[0].Version, '1.8.0');
  assert.equal(disc[1].IsInstalled, true);
  assert.equal(disc[1].Version, '1.4.0');

  // 4) No registry data and unreadable exe version: honestly "unknown", never guessed.
  disc = await discoveryRuntime([]).discoverApps(path.join(probeRoot, 'Programs'));
  assert.equal(disc[0].IsInstalled, true);
  assert.equal(disc[0].Version, 'unknown');

  // 5) A registry scan that throws is treated as empty, never fatal.
  disc = await new HubRuntime({
    fetchImpl: fakeFetch({}),
    settingsDirectory: path.join(probeRoot, 'hub-settings'),
    resourcesPath: probeRoot,
    scanUninstallEntries: async () => { throw new Error('reg.exe vanished'); },
    readExeVersion: async () => ''
  }).discoverApps(path.join(probeRoot, 'Programs'));
  assert.equal(disc[0].IsInstalled, true);

  // 6) The cache serves repeat reads without re-scanning.
  let scans = 0;
  rt = new HubRuntime({
    fetchImpl: fakeFetch({}),
    settingsDirectory: path.join(probeRoot, 'hub-settings'),
    resourcesPath: probeRoot,
    scanUninstallEntries: async () => { scans += 1; return []; },
    readExeVersion: async () => ''
  });
  await rt.getAppsCachedAsync(path.join(probeRoot, 'Programs'));
  await rt.getAppsCachedAsync(path.join(probeRoot, 'Programs'));
  assert.equal(scans, 1);
  await rt.getAppsCachedAsync(path.join(probeRoot, 'Programs'), { force: true });
  assert.equal(scans, 2);

  console.log('runtime tests passed');
})().catch(e => { console.error(e); process.exit(1); });
