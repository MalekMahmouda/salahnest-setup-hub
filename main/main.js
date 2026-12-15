'use strict';

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const {
  app, BrowserWindow, ipcMain, Menu, Tray, Notification, dialog, shell, nativeTheme
} = require('electron');
const { HubRuntime, AppKind, APP_LABELS, RELEASE_PAGES, defaultSettings } = require('./runtime');

const PRODUCT_NAME = 'SalahNest Setup Hub Native Candidate';
const APP_VERSION = require('../package.json').version;
const SETTINGS_DIRECTORY = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), PRODUCT_NAME);
const ICON_PATH = path.join(__dirname, '..', 'assets', 'setup-hub.ico');
const RESOURCE_BASE = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '..', 'resources');
const REVIEW_MODE = process.env.SALAHNEST_SETUP_HUB_REVIEW === '1' || process.argv.includes('--review-preview');
const STARTUP_ARG = process.argv.includes('--startup');

app.setName(PRODUCT_NAME);
app.setAppUserModelId('com.malek.salahnest.setup-hub.native-candidate');
try { app.setPath('userData', SETTINGS_DIRECTORY); } catch { }

const runtime = new HubRuntime({ settingsDirectory: SETTINGS_DIRECTORY, resourcesPath: RESOURCE_BASE, requireShellHelper: app.isPackaged });
let settings = defaultSettings();
let mainWindow = null;
let tray = null;
let isQuitting = false;
let updateBusy = false;
let pendingInstallerPath = null;
let shutdownTimer = null;
let lastSchedulePoll = 0;
let scheduleTimer = null;
const singleInstance = app.requestSingleInstanceLock();

if (!singleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function resolvedLanguage() {
  if (settings.Language === 'Arabic') return 'ar';
  if (settings.Language === 'English') return 'en';
  return String(app.getLocale() || '').toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

function text(en, ar) { return resolvedLanguage() === 'ar' ? ar : en; }

function sendProgress(progress) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('hub:progress', progress);
}

function sendStatus(message, kind = null, phase = 'STATUS', extra = {}) {
  sendProgress({ Kind: kind, Phase: phase, Percent: 100, Message: message, ...extra });
}

function getRecoveryPath(error) {
  const candidate = error?.installerPath;
  if (!error?.retainInstaller || !runtime.isRecoveryInstallerPath(candidate)) return null;
  try { if (!fs.statSync(candidate).isFile()) return null; } catch { return null; }
  return candidate;
}

function setupFailureMessage(error) {
  const file = error?.installerPath || '';
  if (error?.win32Code === 5 || error?.code === 'EACCES') {
    return text(
      `Windows denied starting the SHA-256-verified installer (ERROR_ACCESS_DENIED / EACCES). The file was kept at: ${file || '(path unavailable)'}. Windows Security, SmartScreen, AppLocker, or file permissions may be involved. The Hub does not remove Zone.Identifier or disable security checks. Use the recovery buttons to open the installer through Windows or inspect its folder.`,
      `رفض Windows تشغيل المُثبّت الذي تم التحقق من بصمته SHA-256 (ERROR_ACCESS_DENIED / EACCES). تم الاحتفاظ بالملف في: ${file || '(المسار غير متاح)'}. قد يكون السبب أمان Windows أو SmartScreen أو AppLocker أو أذونات الملف. لا يزيل المركز Zone.Identifier ولا يعطّل فحوص الأمان. استخدم أزرار الاسترداد لفتح المُثبّت عبر Windows أو عرض مجلده.`
    );
  }
  if (error?.win32Code === 1223 || error?.code === 'ECANCELED') {
    return text(
      `The Windows security or elevation prompt was cancelled. The verified installer was kept at: ${file || '(path unavailable)'}. Use the recovery buttons if you want to open it again.`,
      `تم إلغاء نافذة أمان Windows أو طلب الصلاحيات. تم الاحتفاظ بالمُثبّت الذي تم التحقق منه في: ${file || '(المسار غير متاح)'}. استخدم أزرار الاسترداد إذا أردت فتحه مجددًا.`
    );
  }
  return text(`Setup could not be completed: ${error?.message || String(error)}`, `تعذّر إكمال الإعداد: ${error?.message || String(error)}`);
}

let cachedDiscovery = null;
let discoveryError = false;
let appsRefreshPromise = null;

// App discovery (registry scan + exe version probes) always runs in the background.
// The window's state is read from cache only, so a stalled reg.exe or PowerShell can
// never block the main process and freeze the window. A finished scan pushes fresh state.
function refreshApps({ force = false } = {}) {
  const root = settings.DefaultInstallFolder;
  if (appsRefreshPromise) return appsRefreshPromise.then(result =>
    result.root === root ? result : refreshApps({ force: true }));
  appsRefreshPromise = (async () => {
    let apps;
    try {
      apps = await runtime.getAppsCachedAsync(root, { force });
      if (root === settings.DefaultInstallFolder) {
        cachedDiscovery = { root, apps };
        discoveryError = false;
      }
    } catch (error) {
      if (root === settings.DefaultInstallFolder) discoveryError = true;
      return { root, apps: [], error };
    } finally {
      appsRefreshPromise = null;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('hub:state-updated', getState());
    }
    return { root, apps };
  })();
  return appsRefreshPromise;
}

function getState() {
  const cachedApps = cachedDiscovery?.root === settings.DefaultInstallFolder ? cachedDiscovery.apps : null;
  return {
    settings,
    apps: cachedApps || [],
    discoveryPending: !cachedApps && !discoveryError,
    discoveryError,
    version: APP_VERSION,
    productName: PRODUCT_NAME,
    reviewMode: REVIEW_MODE,
    defaultInstallFolder: defaultSettings().DefaultInstallFolder,
    releasePages: RELEASE_PAGES,
    platform: process.platform
  };
}

function setLoginAtStartup(enabled) {
  if (REVIEW_MODE || process.platform !== 'win32') return;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      path: process.execPath,
      args: ['--startup']
    });
  } catch (error) {
    throw new Error(`Could not update the current-user startup preference: ${error.message}`);
  }
}

function updateTray() {
  if (REVIEW_MODE || !settings.KeepInTray) {
    if (tray) {
      tray.destroy();
      tray = null;
    }
    return;
  }
  if (process.platform !== 'win32') return;
  try {
    if (!tray) {
      tray = new Tray(ICON_PATH);
      tray.on('double-click', () => showWindow());
      tray.on('click', () => showWindow());
    }
    tray.setToolTip(PRODUCT_NAME);
    const menu = Menu.buildFromTemplate([
      { label: text('Open Setup Hub', 'فتح مركز التثبيت'), click: () => showWindow() },
      { type: 'separator' },
      { label: text('Quit Setup Hub', 'إنهاء مركز التثبيت'), click: () => quitHub() }
    ]);
    tray.setContextMenu(menu);
  } catch (error) {
    tray = null;
    sendStatus(text(`Tray icon could not be created: ${error.message}`, `تعذّر إنشاء رمز علبة النظام: ${error.message}`));
  }
}

function showWindow() {
  if (!mainWindow) return createWindow(true);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function quitHub() {
  isQuitting = true;
  if (shutdownTimer) clearTimeout(shutdownTimer);
  if (tray) { tray.destroy(); tray = null; }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  app.quit();
}

function createWindow(forceShow = false) {
  if (mainWindow) return mainWindow;
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 560,
    show: false,
    title: 'SalahNest Setup Hub',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1012' : '#f6f6f4',
    icon: ICON_PATH,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => {
    if (forceShow || !(STARTUP_ARG && settings.KeepInTray)) mainWindow.show();
    mainWindow.webContents.send('hub:state-updated', getState());
  });
  mainWindow.on('close', event => {
    if (!isQuitting && settings.KeepInTray && !REVIEW_MODE) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  return mainWindow;
}

function normalizeSettings(incoming) {
  const current = { ...settings };
  const result = { ...current };
  for (const key of ['Language', 'UpdateCheckMode', 'Theme', 'Density']) if (typeof incoming?.[key] === 'string') result[key] = incoming[key];
  for (const key of ['AutoDownloadInstall', 'AskPermission', 'NotifyUpdates', 'IncludePrereleases', 'KeepInTray', 'StartOnLogin']) {
    if (typeof incoming?.[key] === 'boolean') result[key] = incoming[key];
  }
  if (typeof incoming?.DefaultInstallFolder === 'string' && incoming.DefaultInstallFolder.trim()) {
    result.DefaultInstallFolder = path.resolve(incoming.DefaultInstallFolder.trim());
  }
  const scheduleRelevant = ['UpdateCheckMode', 'AutoDownloadInstall', 'AskPermission', 'NotifyUpdates', 'IncludePrereleases'];
  if (scheduleRelevant.some(key => result[key] !== current[key])) result.LastAutoUpdateCheckUtc = null;
  return result;
}

function dueForSchedule(force, manual) {
  if (force) return true;
  if (manual || REVIEW_MODE || settings.UpdateCheckMode === 'ManualOnly') return false;
  if (settings.UpdateCheckMode === 'EveryLaunch') return false; // checked exactly once below at startup
  const last = Date.parse(settings.LastAutoUpdateCheckUtc || '');
  if (!Number.isFinite(last)) return true;
  const interval = settings.UpdateCheckMode === 'Weekly' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  return Date.now() - last >= interval;
}

async function refreshReleases(force) {
  const infos = await runtime.getAllLatestInfo(settings.IncludePrereleases, force);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('hub:releases', infos);
  return infos;
}

async function checkAndApplyUpdates({ force = false, manual = false } = {}) {
  if (REVIEW_MODE) {
    const message = text('Preview mode: network, installers, app launches, startup and tray actions are disabled.', 'وضع المعاينة: الشبكة والتثبيت وتشغيل التطبيقات وبدء التشغيل وعلبة النظام معطّلة.');
    sendStatus(message);
    return { blocked: true, message };
  }
  if (updateBusy) return { busy: true, message: text('An update check is already running.', 'يجري التحقق من التحديثات بالفعل.') };
  if (!dueForSchedule(force, manual)) return { skipped: true, message: '' };
  updateBusy = true;
  pendingInstallerPath = null;
  try {
    settings.LastAutoUpdateCheckUtc = new Date().toISOString();
    settings = runtime.saveSettings(settings);
    const detection = await refreshApps({ force: true });
    if (detection.error) throw detection.error;
    const installed = detection.apps.filter(item => item.IsInstalled && item.Version && item.Version !== 'unknown');
    if (!installed.length) {
      const message = text('No installed apps are eligible for automatic update checks.', 'لا توجد تطبيقات مثبتة مؤهلة للتحقق التلقائي من التحديثات.');
      if (manual || force) { await refreshReleases(true); sendStatus(message, null, 'COMPLETE'); }
      return { updates: [], message };
    }

    sendStatus(text('Checking published app updates…', 'جارٍ التحقق من تحديثات التطبيقات المنشورة…'), null, 'CHECKING');
    const infos = await refreshReleases(true);
    const updates = runtime.computeUpdates(installed, infos);
    if (!updates.length) {
      const message = text('No eligible app updates were found.', 'لم يتم العثور على تحديثات مناسبة للتطبيقات.');
      sendStatus(message, null, 'COMPLETE');
      return { updates: [], message };
    }

    const summary = updates.map(item => `${APP_LABELS[item.Kind]} ${item.CurrentVersion} → ${item.Version}`).join('\n');
    if (settings.NotifyUpdates) {
      try {
        new Notification({
          title: text('Updates available', 'تحديثات متاحة'),
          body: updates.map(item => `${APP_LABELS[item.Kind]} ${item.Version}`).join(' · '),
          icon: ICON_PATH
        }).show();
      } catch { }
    }
    if (!settings.AutoDownloadInstall) {
      const message = text(`Updates are available. Select an app menu to install them:\n${summary}`, `تتوفر تحديثات. اختر قائمة التطبيق لتثبيتها:\n${summary}`);
      sendStatus(message, null, 'UPDATES_FOUND');
      return { updates, message };
    }
    if (settings.AskPermission) {
      const result = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        title: text('Updates available', 'تحديثات متاحة'),
        message: text('Install these verified updates now?', 'هل تريد تثبيت هذه التحديثات الموثّقة الآن؟'),
        detail: summary,
        buttons: [text('Install updates', 'تثبيت التحديثات'), text('Not now', 'ليس الآن')],
        defaultId: 0,
        cancelId: 1,
        noLink: true
      });
      if (result.response !== 0) {
        const message = text('Updates are available; installation was postponed.', 'تتوفر تحديثات؛ تم تأجيل التثبيت.');
        sendStatus(message, null, 'UPDATES_FOUND');
        return { updates, declined: true, message };
      }
    }
    const result = await runtime.applyUpdatesAsync(updates, { report: sendProgress });
    sendStatus(result.Message, null, result.Skipped.length ? 'SKIPPED' : 'COMPLETE');
    await refreshApps({ force: true });
    return { updates, ...result };
  } catch (error) {
    const recoveryPath = getRecoveryPath(error);
    pendingInstallerPath = recoveryPath;
    const message = recoveryPath ? setupFailureMessage(error) : text(`Update check failed: ${error.message}`, `فشل التحقق من التحديثات: ${error.message}`);
    sendStatus(message, null, 'ERROR', { Recovery: recoveryPath ? { Available: true } : null });
    return { error: true, message };
  } finally { updateBusy = false; }
}

function startScheduleTimer() {
  if (scheduleTimer) clearInterval(scheduleTimer);
  scheduleTimer = setInterval(() => {
    if (updateBusy || REVIEW_MODE || !['Automatically', 'Weekly'].includes(settings.UpdateCheckMode)) return;
    const now = Date.now();
    if (now - lastSchedulePoll < 60_000) return;
    lastSchedulePoll = now;
    if (dueForSchedule(false, false)) void checkAndApplyUpdates();
  }, 15_000);
}

function startInitialUpdateCheck() {
  if (REVIEW_MODE || settings.UpdateCheckMode === 'ManualOnly') return;
  if (settings.UpdateCheckMode === 'EveryLaunch' || dueForSchedule(false, false)) {
    setTimeout(() => void checkAndApplyUpdates({ force: settings.UpdateCheckMode === 'EveryLaunch' }), 1200);
  }
}

async function withBusy(message, operation) {
  if (updateBusy) throw new Error(text('Another setup operation is already running.', 'هناك عملية إعداد أخرى قيد التشغيل.'));
  updateBusy = true;
  pendingInstallerPath = null;
  try {
    sendStatus(message, null, 'CHECKING');
    const result = await operation();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('hub:state-updated', getState());
    return result;
  } catch (error) {
    pendingInstallerPath = getRecoveryPath(error);
    const message = setupFailureMessage(error);
    sendStatus(message, null, 'ERROR', { Recovery: pendingInstallerPath ? { Available: true } : null });
    throw error;
  } finally { updateBusy = false; }
}

function assertActionsAllowed() {
  if (REVIEW_MODE) throw new Error(text('Preview mode disables network, installer and app-launch actions.', 'وضع المعاينة يعطّل الشبكة والتثبيت وتشغيل التطبيقات.'));
}

ipcMain.handle('hub:get-state', () => {
  void refreshApps();
  return getState();
});
ipcMain.handle('hub:refresh', async () => {
  if (REVIEW_MODE) { await checkAndApplyUpdates({ force: true, manual: true }); return getState(); }
  await checkAndApplyUpdates({ force: true, manual: true });
  return getState();
});
ipcMain.handle('hub:save-settings', async (_event, incoming) => {
  const next = normalizeSettings(incoming || {});
  if (REVIEW_MODE && (next.StartOnLogin !== settings.StartOnLogin || next.KeepInTray !== settings.KeepInTray)) {
    next.StartOnLogin = settings.StartOnLogin;
    next.KeepInTray = settings.KeepInTray;
  }
  if (path.resolve(next.DefaultInstallFolder) !== next.DefaultInstallFolder) throw new Error(text('Please choose a valid install folder.', 'يرجى اختيار مجلد تثبيت صالح.'));
  if (!REVIEW_MODE && next.StartOnLogin !== settings.StartOnLogin) setLoginAtStartup(next.StartOnLogin);
  const folderChanged = next.DefaultInstallFolder !== settings.DefaultInstallFolder;
  settings = REVIEW_MODE ? next : runtime.saveSettings(next);
  if (folderChanged) { discoveryError = false; void refreshApps({ force: true }); }
  try { nativeTheme.themeSource = settings.Theme === 'Dark' ? 'dark' : settings.Theme === 'Light' ? 'light' : 'system'; } catch { }
  updateTray();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('hub:state-updated', getState());
  startScheduleTimer();
  if (!REVIEW_MODE && settings.UpdateCheckMode !== 'ManualOnly' && settings.UpdateCheckMode !== 'EveryLaunch' && !settings.LastAutoUpdateCheckUtc) {
    setTimeout(() => void checkAndApplyUpdates(), 800);
  }
  return getState();
});
ipcMain.handle('hub:browse-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: text('Choose the default folder for new app installs', 'اختر المجلد الافتراضي لتثبيت التطبيقات الجديدة'),
    defaultPath: settings.DefaultInstallFolder,
    properties: ['openDirectory', 'createDirectory']
  });
  return result.canceled ? null : result.filePaths[0];
});
ipcMain.handle('hub:check-updates', async () => checkAndApplyUpdates({ force: true, manual: true }));
ipcMain.handle('hub:get-releases', async (_event, force) => {
  if (REVIEW_MODE) return {};
  return refreshReleases(Boolean(force));
});
ipcMain.handle('hub:open-release', async (_event, kind, url) => {
  assertActionsAllowed();
  const allowed = RELEASE_PAGES[kind];
  if (!allowed) throw new Error('Unsupported application.');
  const target = typeof url === 'string' && url.startsWith(allowed.replace(/releases$/, '')) ? url : allowed;
  await shell.openExternal(target);
});
ipcMain.handle('hub:open-folder', async (_event, kind) => {
  const apps = (await refreshApps()).apps;
  const appInfo = apps.find(item => item.Kind === kind);
  if (!appInfo?.ExecutablePath) throw new Error(text('No installed app folder was found.', 'لم يتم العثور على مجلد لتطبيق مثبت.'));
  const result = await shell.openPath(path.dirname(appInfo.ExecutablePath));
  if (result) throw new Error(result);
});
ipcMain.handle('hub:open-retained-installer', async () => {
  assertActionsAllowed();
  if (!pendingInstallerPath || !runtime.isRecoveryInstallerPath(pendingInstallerPath) || !fs.existsSync(pendingInstallerPath)) {
    pendingInstallerPath = null;
    throw new Error(text('No retained verified installer is available.', 'لا يوجد مُثبّت موثّق محفوظ للاسترداد.'));
  }
  const result = await shell.openPath(pendingInstallerPath);
  if (result) throw new Error(text(`Windows could not open the installer: ${result}`, `تعذّر على Windows فتح المُثبّت: ${result}`));
  sendStatus(
    text('Windows was asked to open the verified installer. Complete any Windows security prompt and setup wizard; choose the intended folder in the wizard if needed, then refresh the Hub.', 'طُلب من Windows فتح المُثبّت الذي تم التحقق منه. أكمل أي تنبيه أمني ومعالج التثبيت، واختر المجلد المطلوب في المعالج عند الحاجة، ثم حدّث المركز.'),
    null,
    'STATUS'
  );
  return true;
});
ipcMain.handle('hub:open-retained-installer-folder', async () => {
  assertActionsAllowed();
  if (!pendingInstallerPath || !runtime.isRecoveryInstallerPath(pendingInstallerPath) || !fs.existsSync(pendingInstallerPath)) {
    pendingInstallerPath = null;
    throw new Error(text('No retained verified installer is available.', 'لا يوجد مُثبّت موثّق محفوظ للاسترداد.'));
  }
  const result = await shell.openPath(path.dirname(pendingInstallerPath));
  if (result) throw new Error(text(`Windows could not open the installer folder: ${result}`, `تعذّر على Windows فتح مجلد المُثبّت: ${result}`));
  sendStatus(
    text(`The verified installer is saved at: ${pendingInstallerPath}`, `تم حفظ المُثبّت الذي تم التحقق منه في: ${pendingInstallerPath}`),
    null,
    'ERROR',
    { Recovery: { Available: true } }
  );
  return true;
});
ipcMain.handle('hub:open-app', async (_event, kind) => {
  assertActionsAllowed();
  const apps = (await refreshApps()).apps;
  const appInfo = apps.find(item => item.Kind === kind);
  if (!appInfo?.ExecutablePath) throw new Error(text('No installed app folder was found.', 'لم يتم العثور على مجلد لتطبيق مثبت.'));
  const child = spawn(appInfo.ExecutablePath, [], { detached: true, windowsHide: true, shell: false, stdio: 'ignore' });
  child.once('error', error => sendStatus(text(`Could not open ${APP_LABELS[kind]}: ${error.message}`, `تعذّر فتح ${APP_LABELS[kind]}: ${error.message}`), kind, 'ERROR'));
  child.unref();
});
ipcMain.handle('hub:install-latest', async (_event, kind) => {
  assertActionsAllowed();
  if (!Object.values(AppKind).includes(kind)) throw new Error('Unsupported application.');
  return withBusy(text(`Preparing ${APP_LABELS[kind]} installer…`, `جارٍ تجهيز مُثبّت ${APP_LABELS[kind]}…`), async () => {
    const detection = await refreshApps({ force: true });
    if (detection.error) throw detection.error;
    const installDirectory = runtime.getAppInstallDirectory(kind, detection.apps, settings.DefaultInstallFolder);
    const includePrereleases = settings.IncludePrereleases;
    const progress = { report: sendProgress };
    await runtime.installLatestAsync(kind, includePrereleases, installDirectory, progress);
    await refreshApps({ force: true });
    sendProgress({ Kind: kind, Phase: 'COMPLETE', Percent: 100, Message: text(`${APP_LABELS[kind]} is ready.`, `${APP_LABELS[kind]} جاهز.`) });
    return getState();
  });
});
ipcMain.handle('hub:quit', () => quitHub());

app.whenReady().then(() => {
  settings = runtime.loadSettings();
  try { setLoginAtStartup(settings.StartOnLogin); } catch { }
  try { nativeTheme.themeSource = settings.Theme === 'Dark' ? 'dark' : settings.Theme === 'Light' ? 'light' : 'system'; } catch { }
  updateTray();
  createWindow(false);
  void refreshApps({ force: true });
  startScheduleTimer();
  startInitialUpdateCheck();
}).catch(error => {
  dialog.showErrorBox('SalahNest Setup Hub could not start', error?.message || String(error));
  app.quit();
});

app.on('activate', () => showWindow());
app.on('window-all-closed', () => {
  if (!settings.KeepInTray || REVIEW_MODE) app.quit();
});
app.on('before-quit', () => {
  isQuitting = true;
  if (scheduleTimer) clearInterval(scheduleTimer);
  if (tray) { tray.destroy(); tray = null; }
  runtime.dispose();
});
