'use strict';
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { HubRuntime, compareVersions } = require('../main/runtime');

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
  console.log('runtime tests passed');
})().catch(e => { console.error(e); process.exit(1); });
