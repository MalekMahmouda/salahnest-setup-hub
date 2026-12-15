'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const RELEASES = Object.freeze({
  SalahNest: 'https://api.github.com/repos/MalekMahmouda/salahnest/releases?per_page=100',
  DhikrCapsuleWpf: 'https://api.github.com/repos/MalekMahmouda/dhikr-capsule/releases?per_page=100'
});
const RELEASE_PAGES = Object.freeze({
  SalahNest: 'https://github.com/MalekMahmouda/salahnest/releases',
  DhikrCapsuleWpf: 'https://github.com/MalekMahmouda/dhikr-capsule/releases'
});
// The installer version is read from the installer file name. It can differ from the release tag
// (for example tag v1.13.0 carries SalahNest-Setup-1.8.0.exe), so the tag is never used for comparison.
const ASSET_PATTERNS = Object.freeze({
  SalahNest: /^SalahNest-Setup-(\d+(?:\.\d+){1,3})\.exe$/i,
  DhikrCapsuleWpf: /^Dhikr-Capsule-WPF-Setup-(\d+(?:\.\d+){1,3})\.exe$/i
});
const API_HEADERS = Object.freeze({
  'User-Agent': 'SalahNest-Setup-Hub/2.0',
  'Accept': 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28'
});
const RELEASE_CACHE_MS = 10 * 60 * 1000;

const AppKind = Object.freeze({ SalahNest: 'SalahNest', DhikrCapsuleWpf: 'DhikrCapsuleWpf' });
const APP_LABELS = Object.freeze({ SalahNest: 'SalahNest', DhikrCapsuleWpf: 'Dhikr Capsule' });
const APP_IDENTITIES = Object.freeze({
  [AppKind.SalahNest]: Object.freeze({
    ExecutableName: 'SalahNest.exe',
    InstallFolder: 'SalahNest',
    DisplayNamePattern: /^SalahNest(?:\s+\d+(?:\.\d+){1,3})?$/i
  }),
  [AppKind.DhikrCapsuleWpf]: Object.freeze({
    ExecutableName: 'DhikrCapsule.exe',
    InstallFolder: 'Dhikr Capsule WPF',
    DisplayNamePattern: /^Dhikr Capsule WPF(?:\s+\d+(?:\.\d+){1,3})?$/i
  })
});

function localAppData() {
  return process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
}

function defaultSettings() {
  return {
    Language: 'Auto',
    Theme: 'System',
    Density: 'Comfortable',
    UpdateCheckMode: 'Automatically',
    AutoDownloadInstall: true,
    AskPermission: false,
    NotifyUpdates: true,
    IncludePrereleases: false,
    DefaultInstallFolder: path.join(localAppData(), 'Programs'),
    KeepInTray: true,
    StartOnLogin: false,
    LastAutoUpdateCheckUtc: null
  };
}

function expandEnvironmentVariables(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/%([^%]+)%/g, (whole, name) => process.env[name] || whole).trim();
}

function parseNumericVersion(text) {
  const match = String(text || '').match(/\d+(?:\.\d+){1,3}/);
  if (!match) return null;
  const parts = match[0].split('.').map(Number);
  while (parts.length < 4) parts.push(0);
  return { text: match[0], parts };
}

function compareVersions(left, right) {
  const a = typeof left === 'string' ? parseNumericVersion(left) : left;
  const b = typeof right === 'string' ? parseNumericVersion(right) : right;
  if (!a || !b) return 0;
  for (let i = 0; i < 4; i += 1) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] > b.parts[i] ? 1 : -1;
  }
  return 0;
}

function extractSha256(text) {
  const match = String(text || '').match(/(?:sha256:)?\s*([a-fA-F0-9]{64})/i);
  return match ? match[1].toLowerCase() : '';
}

// Runs reg.exe without ever blocking the main process. Resolves '' on any failure,
// including timeouts, so a stalled registry query can never freeze the window.
function runRegistryQuery(args, timeoutMs) {
  if (process.platform !== 'win32') return Promise.resolve('');
  return new Promise(resolve => {
    let child;
    try {
      child = spawn('reg.exe', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { resolve(''); return; }
    let out = '';
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => { try { child.kill(); } catch { } finish(''); }, timeoutMs);
    if (timer.unref) timer.unref();
    child.stdout.on('data', chunk => {
      out += chunk.toString('utf8');
      if (out.length > 8 * 1024 * 1024) { try { child.kill(); } catch { } }
    });
    child.once('error', () => finish(''));
    child.once('close', code => finish(code === 0 ? out : ''));
  });
}

async function registryQuery(key, valueName) {
  const stdout = await runRegistryQuery(['query', key, '/v', valueName], 6000);
  if (!stdout) return '';
  const escaped = valueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const line = String(stdout).split(/\r?\n/).find(row => new RegExp(`^\\s*${escaped}\\s+REG_(?:SZ|EXPAND_SZ)\\s+`, 'i').test(row));
  if (!line) return '';
  const match = line.match(/\s+REG_(?:SZ|EXPAND_SZ)\s+(.*)$/i);
  return match ? expandEnvironmentVariables(match[1].trim()) : '';
}

function registryValueFromText(valueText, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(valueText || '').match(new RegExp(`^\\s*${escaped}\\s+REG_(?:SZ|EXPAND_SZ)\\s+(.*)$`, 'im'));
  return match ? expandEnvironmentVariables(match[1].trim()) : '';
}

// Pure parser for `reg query <uninstall-root> /s` output, kept separate so tests can
// feed it real-world reg.exe transcripts without spawning anything.
function parseUninstallScanText(text) {
  const entries = [];
  let current = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^HKEY_/i.test(line.trim())) {
      if (current && current.DisplayName) entries.push(current);
      current = { Key: line.trim(), DisplayName: '', InstallLocation: '', DisplayIcon: '', DisplayVersion: '' };
      continue;
    }
    if (!current) continue;
    for (const field of ['DisplayName', 'InstallLocation', 'DisplayIcon', 'DisplayVersion']) {
      const value = registryValueFromText(line, field);
      if (value) current[field] = value;
    }
  }
  if (current && current.DisplayName) entries.push(current);
  return entries;
}

function scanUninstallEntries() {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const roots = [
    'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
  ];
  // The three hive scans run in parallel and each is time-boxed, so even a stalled
  // reg.exe resolves (empty) instead of hanging startup.
  return Promise.all(roots.map(root => runRegistryQuery(['query', root, '/s'], 12000)))
    .then(texts => texts.flatMap(parseUninstallScanText));
}

// Reads the version embedded in an .exe's own version resource. Used when the
// registry has no DisplayVersion (or the scan failed), so an installed app whose
// executable carries version info is never reported as "unknown" without a try.
// The path travels through an environment variable, never through command text.
function readExeVersion(exePath, timeoutMs = 8000) {
  if (process.platform !== 'win32' || typeof exePath !== 'string' || !exePath.trim()) return Promise.resolve('');
  return new Promise(resolve => {
    let child;
    try {
      child = spawn('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        '$v = (Get-Item -LiteralPath $env:SALAHNEST_HUB_EXE_PROBE).VersionInfo; if ($v.ProductVersion) { $v.ProductVersion } elseif ($v.FileVersion) { $v.FileVersion }'
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, SALAHNEST_HUB_EXE_PROBE: exePath } });
    } catch { resolve(''); return; }
    let out = '';
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => { try { child.kill(); } catch { } finish(''); }, timeoutMs);
    if (timer.unref) timer.unref();
    child.stdout.on('data', chunk => { out += chunk.toString('utf8'); });
    child.once('error', () => finish(''));
    child.once('close', code => {
      if (code !== 0) return finish('');
      const parsed = parseNumericVersion(out.trim());
      finish(parsed ? parsed.text : '');
    });
  });
}

function resolveDisplayIcon(value) {
  let result = String(value || '').trim();
  if (!result) return '';
  if (result.startsWith('"')) result = result.slice(1, result.indexOf('"', 1));
  else result = result.replace(/,\s*\d+\s*$/, '');
  return expandEnvironmentVariables(result);
}

async function firstExisting(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try { if ((await fsp.stat(candidate)).isFile()) return path.resolve(candidate); } catch { }
  }
  return '';
}

function expectedExecutablePath(candidate, kind) {
  const identity = APP_IDENTITIES[kind];
  if (!identity || typeof candidate !== 'string' || !candidate.trim()) return '';
  const resolved = path.resolve(candidate.trim());
  return path.basename(resolved).toLowerCase() === identity.ExecutableName.toLowerCase() ? resolved : '';
}

function isSameOrWithinPath(candidate, parent) {
  if (!candidate || !parent) return false;
  const normalizedCandidate = path.resolve(candidate).toLowerCase();
  const normalizedParent = path.resolve(parent).toLowerCase();
  const relative = path.relative(normalizedParent, normalizedCandidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function matchingUninstallEntries(entries, kind) {
  const pattern = APP_IDENTITIES[kind]?.DisplayNamePattern;
  if (!pattern) return [];
  return (entries || []).filter(entry => pattern.test(String(entry?.DisplayName || '').trim().replace(/\s+/g, ' ')));
}

function makeShellLaunchError(code, installerPath) {
  let message;
  if (code === 5) {
    message = `Windows denied launching the SHA-256-verified installer (Win32 ERROR_ACCESS_DENIED / EACCES). The file was kept at: ${installerPath}. Windows Security, SmartScreen, AppLocker, or file permissions may be blocking it.`;
  } else if (code === 1223) {
    message = `The Windows security or elevation prompt was cancelled. The verified installer was kept at: ${installerPath}.`;
  } else {
    message = `Windows could not open the verified installer (Win32 error ${code}). The file was kept at: ${installerPath}.`;
  }
  const error = new Error(message);
  error.code = code === 5 ? 'EACCES' : code === 1223 ? 'ECANCELED' : 'WIN32_SHELLEXECUTE';
  error.win32Code = code;
  error.installerPath = installerPath;
  error.retainInstaller = true;
  return error;
}

class HubRuntime {
  constructor(options = {}) {
    this.fetch = options.fetchImpl || globalThis.fetch;
    this.settingsDirectory = options.settingsDirectory || path.join(localAppData(), 'SalahNest Setup Hub Native Candidate');
    this.settingsPath = path.join(this.settingsDirectory, 'settings.json');
    this.resourcesPath = options.resourcesPath || (process.resourcesPath || path.resolve(__dirname, '..', 'resources'));
    this.downloadDirectory = options.downloadDirectory || path.join(this.settingsDirectory, 'Installers');
    this.launchHelperPath = options.launchHelperPath || path.join(this.resourcesPath, 'bin', 'installer-launch-helper.exe');
    this.requireShellHelper = Boolean(options.requireShellHelper);
    this.timeoutMs = options.timeoutMs || 45000;
    this.platform = options.platform || process.platform;
    this.spawnImpl = options.spawnImpl || spawn;
    this.scanUninstallEntries = options.scanUninstallEntries || scanUninstallEntries;
    this.registryQuery = options.registryQuery || registryQuery;
    this.readExeVersion = options.readExeVersion || readExeVersion;
    this._releaseCache = new Map();
    this._appsCache = null;
    this.hubInstallDirectory = path.resolve(options.hubInstallDirectory || path.dirname(process.execPath));
    if (typeof this.fetch !== 'function') throw new Error('This Electron runtime does not provide fetch().');
  }

  loadSettings() {
    const base = defaultSettings();
    try {
      const saved = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
      if (['Auto', 'English', 'Arabic'].includes(saved.Language)) base.Language = saved.Language;
      if (['System', 'Light', 'Dark'].includes(saved.Theme)) base.Theme = saved.Theme;
      if (['Comfortable', 'Compact'].includes(saved.Density)) base.Density = saved.Density;
      if (['Automatically', 'EveryLaunch', 'Weekly', 'ManualOnly'].includes(saved.UpdateCheckMode)) base.UpdateCheckMode = saved.UpdateCheckMode;
      for (const key of ['AutoDownloadInstall', 'AskPermission', 'NotifyUpdates', 'IncludePrereleases', 'KeepInTray', 'StartOnLogin']) {
        if (typeof saved[key] === 'boolean') base[key] = saved[key];
      }
      if (typeof saved.DefaultInstallFolder === 'string' && saved.DefaultInstallFolder.trim()) {
        base.DefaultInstallFolder = path.resolve(expandEnvironmentVariables(saved.DefaultInstallFolder));
      }
      if (typeof saved.LastAutoUpdateCheckUtc === 'string' && !Number.isNaN(Date.parse(saved.LastAutoUpdateCheckUtc))) {
        base.LastAutoUpdateCheckUtc = new Date(saved.LastAutoUpdateCheckUtc).toISOString();
      }
    } catch { }
    return base;
  }

  saveSettings(settings) {
    const defaults = defaultSettings();
    const clean = { ...defaults };
    if (['Auto', 'English', 'Arabic'].includes(settings?.Language)) clean.Language = settings.Language;
    if (['System', 'Light', 'Dark'].includes(settings?.Theme)) clean.Theme = settings.Theme;
    if (['Comfortable', 'Compact'].includes(settings?.Density)) clean.Density = settings.Density;
    if (['Automatically', 'EveryLaunch', 'Weekly', 'ManualOnly'].includes(settings?.UpdateCheckMode)) clean.UpdateCheckMode = settings.UpdateCheckMode;
    for (const key of ['AutoDownloadInstall', 'AskPermission', 'NotifyUpdates', 'IncludePrereleases', 'KeepInTray', 'StartOnLogin']) {
      if (typeof settings?.[key] === 'boolean') clean[key] = settings[key];
    }
    if (typeof settings?.DefaultInstallFolder === 'string' && settings.DefaultInstallFolder.trim()) clean.DefaultInstallFolder = path.resolve(expandEnvironmentVariables(settings.DefaultInstallFolder));
    if (typeof settings?.LastAutoUpdateCheckUtc === 'string' && !Number.isNaN(Date.parse(settings.LastAutoUpdateCheckUtc))) clean.LastAutoUpdateCheckUtc = new Date(settings.LastAutoUpdateCheckUtc).toISOString();
    fs.mkdirSync(this.settingsDirectory, { recursive: true });
    const temp = `${this.settingsPath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(clean, null, 2), { encoding: 'utf8' });
    fs.renameSync(temp, this.settingsPath);
    return clean;
  }

  getNewInstallFolder(kind, defaultRoot) {
    const identity = APP_IDENTITIES[kind];
    if (!identity) throw new Error(`No product-specific install folder is configured for ${kind}.`);
    const root = path.resolve(expandEnvironmentVariables(defaultRoot || path.join(localAppData(), 'Programs')));
    const target = path.join(root, identity.InstallFolder);
    if (isSameOrWithinPath(target, this.hubInstallDirectory)) {
      throw new Error(`New ${APP_LABELS[kind]} installs cannot be placed inside the Setup Hub folder (${this.hubInstallDirectory}). Choose a separate install root.`);
    }
    return target;
  }

  getAppInstallDirectory(kind, apps, defaultRoot) {
    const identity = APP_IDENTITIES[kind];
    if (!identity) throw new Error(`No product-specific install folder is configured for ${kind}.`);
    const installed = (apps || []).find(item => item?.Kind === kind && item.IsInstalled && expectedExecutablePath(item.ExecutablePath, kind));
    if (installed) return path.dirname(path.resolve(installed.ExecutablePath));
    return this.getNewInstallFolder(kind, defaultRoot);
  }

  isRecoveryInstallerPath(candidate) {
    if (typeof candidate !== 'string' || !candidate.trim()) return false;
    const normalize = value => path.resolve(value).toLowerCase();
    const selected = normalize(candidate);
    const downloadRoot = `${normalize(this.downloadDirectory)}${path.sep.toLowerCase()}`;
    if (selected.startsWith(downloadRoot)) return true;
    return false;
  }

  async discoverApps(defaultRoot) {
    const localPrograms = path.join(localAppData(), 'Programs');
    const programRoots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
    const [uninstallEntries, wpfRegDir] = await Promise.all([
      this.scanUninstallEntries().catch(() => []),
      this.registryQuery('HKCU\\Software\\Dhikr Capsule WPF', 'InstallDir').catch(() => '')
    ]);
    const defaultBase = path.resolve(expandEnvironmentVariables(defaultRoot || localPrograms));
    const salahEntries = matchingUninstallEntries(uninstallEntries, AppKind.SalahNest);
    const entryExeCandidates = (entries, kind) => entries.flatMap(entry => [
      entry.InstallLocation ? path.join(expandEnvironmentVariables(entry.InstallLocation), APP_IDENTITIES[kind].ExecutableName) : '',
      entry.DisplayIcon ? resolveDisplayIcon(entry.DisplayIcon) : ''
    ].map(candidate => expectedExecutablePath(candidate, kind)).filter(Boolean));
    const fallbackCandidates = (kind, roots) => roots
      .map(root => expectedExecutablePath(path.join(root, APP_IDENTITIES[kind].InstallFolder, APP_IDENTITIES[kind].ExecutableName), kind))
      .filter(candidate => candidate && !isSameOrWithinPath(candidate, this.hubInstallDirectory));

    // Registry entries are trusted only when both the product name is exact and the expected app executable exists.
    // In particular, "SalahNest Setup Hub ..." is not a SalahNest product entry, and its DisplayIcon is ignored.
    const salahCandidates = [
      ...entryExeCandidates(salahEntries, AppKind.SalahNest),
      ...fallbackCandidates(AppKind.SalahNest, [...programRoots, localPrograms, defaultBase])
    ];
    const wpfCandidates = [
      expectedExecutablePath(wpfRegDir && path.join(expandEnvironmentVariables(wpfRegDir), APP_IDENTITIES[AppKind.DhikrCapsuleWpf].ExecutableName), AppKind.DhikrCapsuleWpf),
      ...entryExeCandidates(matchingUninstallEntries(uninstallEntries, AppKind.DhikrCapsuleWpf), AppKind.DhikrCapsuleWpf),
      ...fallbackCandidates(AppKind.DhikrCapsuleWpf, [...programRoots, localPrograms, defaultBase])
    ].filter(candidate => candidate && !isSameOrWithinPath(candidate, this.hubInstallDirectory));
    const detect = async (kind, candidates) => {
      const exe = await firstExisting(candidates.filter(candidate => !isSameOrWithinPath(candidate, this.hubInstallDirectory)));
      let version = '';
      if (exe) {
        const versionForPath = matchingUninstallEntries(uninstallEntries, kind).find(entry =>
          parseNumericVersion(entry.DisplayVersion) && entryExeCandidates([entry], kind)
            .some(candidate => candidate.toLowerCase() === exe.toLowerCase()));
        const fromExe = versionForPath ? '' : await this.readExeVersion(exe).catch(() => '');
        version = versionForPath?.DisplayVersion || parseNumericVersion(fromExe)?.text || 'unknown';
      }
      return { Kind: kind, DisplayName: APP_LABELS[kind], ExecutablePath: exe || null, Version: version, IsInstalled: Boolean(exe) };
    };
    return Promise.all([
      detect(AppKind.SalahNest, salahCandidates),
      detect(AppKind.DhikrCapsuleWpf, wpfCandidates)
    ]);
  }

  // Cached discovery for the window's state: repeated state reads never re-run the
  // registry scan. force=true (startup, after installs, manual refresh) re-scans.
  async getAppsCachedAsync(defaultRoot, { force = false, ttlMs = 60000 } = {}) {
    if (!force && this._appsCache?.root === defaultRoot && this._appsCache && Date.now() - this._appsCache.at < ttlMs) return this._appsCache.value;
    const value = await this.discoverApps(defaultRoot);
    this._appsCache = { root: defaultRoot, at: Date.now(), value };
    return value;
  }

  async isRunning(kind) {
    if (process.platform !== 'win32') return false;
    const image = APP_IDENTITIES[kind]?.ExecutableName;
    if (!image) return false;
    const out = await new Promise(resolve => {
      let child;
      try {
        child = spawn('tasklist.exe', ['/FI', `IMAGENAME eq ${image}`, '/FO', 'CSV', '/NH'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      } catch { resolve(''); return; }
      let buf = '';
      let done = false;
      const finish = value => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
      const timer = setTimeout(() => { try { child.kill(); } catch { } finish(''); }, 7000);
      if (timer.unref) timer.unref();
      child.stdout.on('data', chunk => { buf += chunk.toString('utf8'); });
      child.once('error', () => finish(''));
      child.once('close', code => finish(code === 0 ? buf : ''));
    });
    return out.toLowerCase().includes(image.toLowerCase());
  }

  async _fetch(url, options = {}, timeoutMs = this.timeoutMs) {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signals = [timeoutSignal, options.signal].filter(Boolean);
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    return this.fetch(url, { ...options, signal });
  }


  async _getDigest(release, asset, cancellationToken) {
    const fromDigest = String(asset.digest || '').match(/^sha256:([a-fA-F0-9]{64})$/);
    if (fromDigest) return fromDigest[1].toLowerCase();
    const assets = release.assets || [];
    const sidecar = assets.find(candidate => candidate.name === `${asset.name}.sha256` && candidate.browser_download_url);
    if (sidecar) {
      const response = await this._fetch(sidecar.browser_download_url, { headers: API_HEADERS, signal: cancellationToken }, 25000);
      if (response.ok) { const found = extractSha256(await response.text()); if (found) return found; }
    }
    const sums = assets.find(candidate => /^SHA256SUMS.*\.txt$/i.test(candidate.name) && candidate.browser_download_url);
    if (sums) {
      const response = await this._fetch(sums.browser_download_url, { headers: API_HEADERS, signal: cancellationToken }, 25000);
      if (response.ok) {
        for (const line of (await response.text()).split(/\r?\n/)) {
          const m = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
          if (m && m[2].trim() === asset.name) return m[1].toLowerCase();
        }
      }
    }
    return '';
  }

  /** Newest published Windows installer for an app, or null. Throws when GitHub cannot be reached. */
  async findLatestReleaseAsync(kind, includePrereleases, progress, cancellationToken = new AbortController().signal) {
    const endpoint = RELEASES[kind];
    const pattern = ASSET_PATTERNS[kind];
    if (!endpoint || !pattern) throw new Error(`No update source is configured for ${kind}.`);
    progress?.report({ Kind: kind, Phase: 'CHECKING', Percent: 5, Message: `Checking ${APP_LABELS[kind]} releases…` });
    const response = await this._fetch(endpoint, { headers: API_HEADERS, signal: cancellationToken }, 30000);
    if (response.status === 403 || response.status === 429) throw new Error('GitHub is limiting requests from this network right now. Try again in a few minutes.');
    if (!response.ok) throw new Error(`GitHub release query failed for ${APP_LABELS[kind]} (${response.status}).`);
    const releases = await response.json();
    const candidates = [];
    for (const release of releases) {
      if (release.draft || (release.prerelease && !includePrereleases)) continue;
      const asset = (release.assets || []).find(candidate => pattern.test(candidate.name) && candidate.browser_download_url);
      if (!asset) continue;
      const version = asset.name.match(pattern)[1];
      let sha256 = '';
      try { sha256 = await this._getDigest(release, asset, cancellationToken); } catch { sha256 = ''; }
      if (!sha256) continue;
      candidates.push({
        Kind: kind,
        Version: version,
        Tag: String(release.tag_name || ''),
        AssetName: asset.name,
        DownloadUrl: String(asset.browser_download_url),
        Sha256: sha256,
        IsPrerelease: Boolean(release.prerelease),
        ReleaseUrl: String(release.html_url || ''),
        Notes: String(release.body || '').slice(0, 4000),
        Size: Number(asset.size || 0),
        PublishedAt: Date.parse(asset.updated_at || release.published_at || '') || 0
      });
    }
    candidates.sort((a, b) => compareVersions(b.Version, a.Version) || b.PublishedAt - a.PublishedAt);
    return candidates[0] || null;
  }

  /** Cached, per-app release lookup used by the cards. Never throws: errors are returned per app. */
  async getLatestInfo(kind, includePrereleases, force = false, progress) {
    const key = `${kind}:${includePrereleases ? 'pre' : 'stable'}`;
    const cached = this._releaseCache.get(key);
    if (!force && cached && Date.now() - cached.at < RELEASE_CACHE_MS) return { ...cached.value, Cached: true };
    try {
      const release = await this.findLatestReleaseAsync(kind, includePrereleases, progress);
      const value = { Kind: kind, Release: release, Error: null, CheckedAt: new Date().toISOString(), ReleasePage: RELEASE_PAGES[kind] };
      if (!release) value.Error = `No Windows installer with a verifiable SHA-256 was found for ${APP_LABELS[kind]}.`;
      this._releaseCache.set(key, { at: Date.now(), value });
      return value;
    } catch (error) {
      const message = error?.name === 'TimeoutError' ? 'GitHub did not answer in time. Check your connection and retry.' : (error?.message || String(error));
      if (cached) return { ...cached.value, Cached: true, Error: message, Stale: true };
      return { Kind: kind, Release: null, Error: message, CheckedAt: new Date().toISOString(), ReleasePage: RELEASE_PAGES[kind] };
    }
  }

  async getAllLatestInfo(includePrereleases, force = false, progress) {
    const kinds = Object.values(AppKind);
    const results = await Promise.all(kinds.map(kind => this.getLatestInfo(kind, includePrereleases, force, progress)));
    return Object.fromEntries(results.map(item => [item.Kind, item]));
  }

  _isNewer(release, installedVersion) {
    if (!release || !installedVersion || installedVersion === 'unknown') return false;
    const installed = parseNumericVersion(installedVersion);
    const candidate = parseNumericVersion(release.Version);
    if (!installed || !candidate) return false;
    const compared = compareVersions(candidate, installed);
    if (compared > 0) return true;
    if (compared < 0) return false;
    const installedTag = String(installedVersion).replace(/^v/i, '').trim();
    const releaseTag = String(release.Tag).replace(/^v/i, '').trim();
    if (installedTag.toLowerCase() === releaseTag.toLowerCase()) return false;
    return installedTag.includes('-') && !release.IsPrerelease;
  }

  computeUpdates(apps, infos) {
    const updates = [];
    for (const app of apps || []) {
      if (!app?.ExecutablePath || !app.Version || app.Version === 'unknown') continue;
      const release = infos?.[app.Kind]?.Release;
      if (!release || !this._isNewer(release, app.Version)) continue;
      updates.push({ ...release, CurrentVersion: app.Version, ExistingExePath: app.ExecutablePath });
    }
    return updates;
  }

  async checkUpdatesAsync(apps, includePrereleases, progress, cancellationToken = new AbortController().signal) {
    const updates = [];
    for (const app of apps || []) {
      if (!app?.ExecutablePath || !app.Version || app.Version === 'unknown') continue;
      const release = await this.findLatestReleaseAsync(app.Kind, includePrereleases, progress, cancellationToken);
      if (!release || !this._isNewer(release, app.Version)) continue;
      updates.push({ ...release, CurrentVersion: app.Version, ExistingExePath: app.ExecutablePath });
    }
    return updates;
  }

  async downloadVerifiedInstaller(update, progress, cancellationToken = new AbortController().signal) {
    if (!/^[a-f0-9]{64}$/i.test(String(update?.Sha256 || ''))) throw new Error(`No trusted SHA-256 is available for ${update?.AssetName || 'the installer'}.`);
    const response = await this._fetch(update.DownloadUrl, { headers: { 'User-Agent': API_HEADERS['User-Agent'], Accept: 'application/octet-stream' }, signal: cancellationToken }, 120000);
    if (!response.ok || !response.body) throw new Error(`Download failed for ${update.AssetName} (${response.status}).`);
    const safeKind = update.Kind === AppKind.DhikrCapsuleWpf ? 'Dhikr-Capsule' : 'SalahNest';
    const safeVersion = String(update.Version || 'unknown').replace(/[^0-9A-Za-z.-]/g, '_');
    await fsp.mkdir(this.downloadDirectory, { recursive: true });
    const target = path.join(this.downloadDirectory, `SalahNestHub-${safeKind}-${safeVersion}-${crypto.randomUUID()}.exe`);
    const hash = crypto.createHash('sha256');
    let received = 0;
    const total = Number(response.headers.get('content-length')) || Number(update.Size) || 0;
    const transform = new Transform({
      transform(chunk, _encoding, callback) {
        received += chunk.length;
        hash.update(chunk);
        const percent = total > 0 ? Math.max(1, Math.min(94, Math.floor((received / total) * 94))) : 0;
        progress?.report({ Kind: update.Kind, Phase: 'DOWNLOADING', Percent: percent, Message: `Downloading ${APP_LABELS[update.Kind]} ${update.Version}…`, Received: received, Total: total });
        callback(null, chunk);
      }
    });
    try {
      progress?.report({ Kind: update.Kind, Phase: 'DOWNLOADING', Percent: 1, Message: `Downloading ${APP_LABELS[update.Kind]} ${update.Version}…`, Received: 0, Total: total });
      await pipeline(Readable.fromWeb(response.body), transform, fs.createWriteStream(target, { flags: 'wx' }), { signal: cancellationToken });
      const actual = hash.digest('hex').toLowerCase();
      if (actual !== String(update.Sha256).toLowerCase()) throw new Error(`SHA-256 mismatch for ${APP_LABELS[update.Kind]} ${update.Version}. Installer was not opened.`);
      progress?.report({ Kind: update.Kind, Phase: 'VERIFYING', Percent: 100, Message: `Verified SHA-256 for ${APP_LABELS[update.Kind]} ${update.Version}.` });
      return target;
    } catch (error) {
      try { await fsp.unlink(target); } catch { }
      throw error;
    }
  }

  _launchInstaller(installerPath, installDirectory, silent, cancellationToken, progress, kind = null) {
    if (this.platform !== 'win32') return Promise.reject(new Error('Windows app installers can only be launched on Windows.'));
    return new Promise((resolve, reject) => {
      if (cancellationToken?.aborted) return reject(cancellationToken.reason || new Error('Operation cancelled.'));
      const useShellHelper = Boolean(this.launchHelperPath && fs.existsSync(this.launchHelperPath));
      if (this.requireShellHelper && !useShellHelper) {
        const error = new Error('The bundled native Windows shell-launch helper is missing. The installer was not started.');
        error.code = 'ENOENT';
        error.installerPath = installerPath;
        error.retainInstaller = true;
        return reject(error);
      }
      const args = [];
      if (!useShellHelper && silent) args.push('/S');
      if (!useShellHelper && installDirectory) args.push(`/D=${path.resolve(installDirectory)}`);
      const spawnOptions = useShellHelper
        ? {
            windowsHide: true,
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
              ...process.env,
              SALAHNEST_HUB_INSTALLER: installerPath,
              SALAHNEST_HUB_INSTALL_DIR: installDirectory ? path.resolve(installDirectory) : '',
              SALAHNEST_HUB_SILENT: silent ? '1' : '0'
            }
          }
        : { windowsHide: Boolean(silent), windowsVerbatimArguments: true, shell: false, stdio: 'ignore' };
      let child;
      try {
        // The helper invokes the verified .exe via ShellExecuteEx so Windows can show its native security/elevation UI.
        // It receives paths through environment variables; the helper builds NSIS's required raw final /D=path token.
        child = this.spawnImpl(useShellHelper ? this.launchHelperPath : installerPath, args, spawnOptions);
      } catch (error) {
        error.installerPath = installerPath;
        error.retainInstaller = true;
        reject(error);
        return;
      }
      let settled = false;
      let outputBuffer = '';
      let shellErrorCode = null;
      let installerExitCode = null;
      let noProcessHandle = false;
      const finish = (error, code) => {
        if (settled) return;
        settled = true;
        cancellationToken?.removeEventListener('abort', onAbort);
        if (error) reject(error);
        else if (code !== 0) reject(new Error(`Installer exited with code ${code}.`));
        else resolve();
      };
      const onAbort = () => { try { child.kill(); } catch { } finish(cancellationToken.reason || new Error('Operation cancelled.'), null); };
      cancellationToken?.addEventListener('abort', onAbort, { once: true });
      const reportStarted = () => {
        if (silent) return;
        progress?.report({
          Kind: kind,
          Phase: 'INSTALLING',
          Percent: 100,
          Message: `Windows opened the ${APP_LABELS[kind] || 'app'} setup wizard. Finish or cancel its wizard to continue.`
        });
      };
      if (useShellHelper && child.stdout) {
        child.stdout.on('data', chunk => {
          outputBuffer += chunk.toString('ascii');
          let newline;
          while ((newline = outputBuffer.indexOf('\n')) >= 0) {
            const line = outputBuffer.slice(0, newline).trim();
            outputBuffer = outputBuffer.slice(newline + 1);
            const match = line.match(/^(STARTED|SHELLEXECUTE_ERROR|FILE_ERROR|WAIT_ERROR|INSTALLER_EXIT|NO_PROCESS_HANDLE|CONFIG_ERROR)\s*(\d+)?$/);
            if (!match) continue;
            const value = match[2] === undefined ? 0 : Number(match[2]);
            if (match[1] === 'STARTED') reportStarted();
            else if (['SHELLEXECUTE_ERROR', 'FILE_ERROR', 'WAIT_ERROR', 'CONFIG_ERROR'].includes(match[1])) shellErrorCode = value;
            else if (match[1] === 'INSTALLER_EXIT') installerExitCode = value;
            else if (match[1] === 'NO_PROCESS_HANDLE') noProcessHandle = true;
          }
        });
      }
      child.once('spawn', () => { if (!useShellHelper) reportStarted(); });
      child.once('error', error => {
        error.installerPath = installerPath;
        error.retainInstaller = true;
        finish(error, null);
      });
      child.once('close', (code, signal) => {
        if (signal) return finish(new Error(`Installer launch closed (${signal}).`), null);
        if (!useShellHelper) return finish(null, code);
        if (shellErrorCode !== null) return finish(makeShellLaunchError(shellErrorCode, installerPath), null);
        if (noProcessHandle || (code === 11 && installerExitCode === null)) {
          const error = makeShellLaunchError(0, installerPath);
          error.message = `Windows accepted the installer request but did not return a process handle. The verified installer was kept at: ${installerPath}. Use the Windows recovery buttons to open it manually.`;
          error.code = 'NO_PROCESS_HANDLE';
          return finish(error, null);
        }
        if (installerExitCode !== null && installerExitCode !== 0) {
          return finish(new Error(`Installer exited with code ${installerExitCode}.`), null);
        }
        if (code !== 0 || installerExitCode !== 0) {
          return finish(new Error('The Windows installer launcher did not report a completed setup process.'), null);
        }
        finish(null, 0);
      });
    });
  }

  async runInteractiveInstallerAsync(installerPath, installDirectory, cancellationToken = new AbortController().signal, progress, kind = null) {
    await this._launchInstaller(installerPath, installDirectory, false, cancellationToken, progress, kind);
  }

  async verifyInstalledAsync(kind, expectedVersion, progress, attempts = 8, installDirectory = '') {
    let lastDetected = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const detectionRoot = installDirectory ? path.dirname(installDirectory) : undefined;
      const appInfo = (await this.discoverApps(detectionRoot)).find(item => item.Kind === kind);
      if (appInfo?.ExecutablePath) {
        const expected = parseNumericVersion(expectedVersion);
        const detected = parseNumericVersion(appInfo.Version);
        if (!expected || (detected && compareVersions(detected, expected) >= 0)) {
          progress?.report({
            Kind: kind,
            Phase: 'VERIFYING',
            Percent: 100,
            Message: `Confirmed ${APP_LABELS[kind]} is present at ${appInfo.ExecutablePath}.`
          });
          return appInfo;
        }
        lastDetected = `${appInfo.Version} at ${appInfo.ExecutablePath}`;
      }
      if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 500));
    }
    const detectedText = lastDetected ? ` Detected version: ${lastDetected}.` : '';
    throw new Error(`${APP_LABELS[kind] || 'The app'} installer closed, but the installed app was not detected at the expected version.${detectedText} The setup may have been cancelled or blocked; check any Windows security or elevation prompt and try again.`);
  }

  async installLatestAsync(kind, includePrereleases, installDirectory, progress, cancellationToken = new AbortController().signal) {
    const release = await this.findLatestReleaseAsync(kind, includePrereleases, progress, cancellationToken);
    if (!release) throw new Error(`No published Windows installer with a verifiable SHA-256 was found for ${APP_LABELS[kind]}.`);
    let installerPath = '';
    let preserveInstaller = false;
    try {
      installerPath = await this.downloadVerifiedInstaller(release, progress, cancellationToken);
      progress?.report({ Kind: kind, Phase: 'INSTALLING', Percent: 100, Message: `Launching the visible ${APP_LABELS[kind]} setup wizard…` });
      await this.runInteractiveInstallerAsync(installerPath, installDirectory, cancellationToken, progress, kind);
      let installed;
      try { installed = await this.verifyInstalledAsync(kind, release.Version, progress, 8, installDirectory); }
      catch (error) {
        error.installerPath = installerPath;
        error.retainInstaller = true;
        throw error;
      }
      progress?.report({ Kind: kind, Phase: 'COMPLETE', Percent: 100, Message: `${APP_LABELS[kind]} ${release.Version} installed and detected.` });
      return { ...release, InstalledPath: installed.ExecutablePath };
    } catch (error) {
      preserveInstaller = Boolean(error?.retainInstaller);
      throw error;
    } finally { if (installerPath && !preserveInstaller) { try { await fsp.unlink(installerPath); } catch { } } }
  }

  async applyUpdatesAsync(updates, progress, cancellationToken = new AbortController().signal) {
    const completed = [];
    const skipped = [];
    for (const update of updates || []) {
      if (await this.isRunning(update.Kind)) {
        skipped.push(`${APP_LABELS[update.Kind]} (currently running)`);
        progress?.report({ Kind: update.Kind, Phase: 'SKIPPED', Percent: 100, Message: `${APP_LABELS[update.Kind]} is running; update deferred.` });
        continue;
      }
      let installerPath = '';
      let preserveInstaller = false;
      try {
        installerPath = await this.downloadVerifiedInstaller(update, progress, cancellationToken);
        const installDirectory = update.ExistingExePath ? path.dirname(update.ExistingExePath) : '';
        progress?.report({ Kind: update.Kind, Phase: 'INSTALLING', Percent: 100, Message: `Applying verified ${APP_LABELS[update.Kind]} ${update.Version} update…` });
        await this._launchInstaller(installerPath, installDirectory, true, cancellationToken, progress, update.Kind);
        await this.verifyInstalledAsync(update.Kind, update.Version, progress, 8, installDirectory);
        completed.push(`${APP_LABELS[update.Kind]} ${update.Version}`);
      } catch (error) {
        preserveInstaller = Boolean(error?.retainInstaller);
        throw error;
      } finally { if (installerPath && !preserveInstaller) { try { await fsp.unlink(installerPath); } catch { } } }
    }
    const message = `Updated: ${completed.length ? completed.join(', ') : 'none'}${skipped.length ? `. Deferred: ${skipped.join(', ')}. Close the app and check again.` : ''}`;
    progress?.report({ Kind: null, Phase: skipped.length && !completed.length ? 'SKIPPED' : 'COMPLETE', Percent: 100, Message: message });
    return { Completed: completed, Skipped: skipped, Message: message };
  }

  dispose() { /* Http fetch is request-scoped; no persistent handles are held. */ }
}

module.exports = {
  HubRuntime,
  AppKind,
  APP_LABELS,
  API_HEADERS,
  defaultSettings,
  parseNumericVersion,
  compareVersions,
  extractSha256,
  parseUninstallScanText,
  RELEASE_PAGES,
  expandEnvironmentVariables
};
