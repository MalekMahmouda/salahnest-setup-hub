'use strict';

const byId = id => document.getElementById(id);
const BUSY_PHASES = ['CHECKING', 'DOWNLOADING', 'VERIFYING', 'INSTALLING'];
const APPS = [
  { kind: 'SalahNest', name: 'SalahNest', logo: '../assets/salahnest-mark.png',
    desc: 'Prayer times, Quran, Qibla and more in your SalahNest desktop app.',
    terms: 'salahnest prayer times quran qibla desktop سلاحنست مواقيت الصلاة القرآن القبلة' },
  { kind: 'DhikrCapsuleWpf', name: 'Dhikr Capsule', logo: '../assets/dhikr-capsule.png',
    desc: 'A small widget with a prayer countdown, all five prayer times, dhikr reminders and its own settings.',
    terms: 'dhikr capsule widget prayer countdown reminders dua كبسولة الذكر أذكار مواقيت الصلاة' }
];
const state = { data: null, apps: [], releases: null, checking: false, language: 'en', draft: null, busy: false, progress: {}, errors: {}, toastTimer: null, view: 'grid' };

const ar = {
  'Setup Hub': 'مركز التثبيت', 'SalahNest and Dhikr Capsule for Windows': 'سلاحنست وكبسولة الذكر لنظام Windows',
  'Search apps': 'ابحث عن التطبيقات', 'Check for updates (F5)': 'التحقق من التحديثات (F5)', 'Settings (Ctrl ,)': 'الإعدادات (Ctrl ,)',
  'Grid view': 'عرض شبكي', 'List view': 'عرض قائمة', 'No apps match your search': 'لا توجد تطبيقات مطابقة للبحث',
  'Try a different name, or clear the search box.': 'جرّب اسمًا آخر أو امسح خانة البحث.', 'Clear search': 'مسح البحث',
  'Open installer with Windows': 'فتح المُثبّت عبر Windows', 'Open download folder': 'فتح مجلد التنزيل',
  'Settings': 'الإعدادات', 'Appearance': 'المظهر', 'Theme': 'السمة', 'System': 'النظام', 'Light': 'فاتح', 'Dark': 'داكن',
  'Density': 'الكثافة', 'Comfortable': 'مريحة', 'Compact': 'مدمجة', 'Language': 'اللغة', 'Auto': 'تلقائي',
  'Updates': 'التحديثات', 'Check for updates': 'التحقق من التحديثات', 'Daily': 'يوميًا', 'Every launch': 'عند كل تشغيل', 'Weekly': 'أسبوعيًا', 'Manual only': 'يدوي فقط',
  'Install updates automatically': 'تثبيت التحديثات تلقائيًا', 'Ask once before applying updates': 'السؤال مرة واحدة قبل تطبيق التحديثات',
  'Notify me when an update is found': 'إشعاري عند العثور على تحديث', 'Include pre-releases': 'تضمين الإصدارات التجريبية',
  'Every download is verified against its published SHA-256 before it opens. Apps that are running are updated later.': 'يتم التحقق من كل تنزيل عبر بصمة SHA-256 المنشورة قبل فتحه. التطبيقات المفتوحة تُحدَّث لاحقًا.',
  'Install folder': 'مجلد التثبيت', 'Browse': 'استعراض', 'Reset': 'إعادة ضبط',
  'New installs use this folder. Updates stay where the app is already installed.': 'تستخدم التثبيتات الجديدة هذا المجلد. وتبقى التحديثات في مكان التثبيت الحالي.',
  'Background': 'الخلفية', 'Keep running in the tray when the window is closed': 'الاستمرار في علبة النظام عند إغلاق النافذة',
  'Start Setup Hub when I sign in': 'تشغيل مركز التثبيت عند تسجيل الدخول', 'About': 'حول',
  'Installers are .exe setup files. The Hub bundles its own runtime, so nothing else needs to be installed.': 'المُثبّتات ملفات .exe. يتضمن المركز بيئة التشغيل الخاصة به فلا حاجة لتثبيت أي شيء آخر.',
  'Quit Setup Hub': 'إنهاء مركز التثبيت', 'Cancel': 'إلغاء', 'Save': 'حفظ',
  'Please choose a valid install folder.': 'يرجى اختيار مجلد تثبيت صالح.',
  'A small widget with a prayer countdown, all five prayer times, dhikr reminders and its own settings.': 'أداة صغيرة تعرض العد التنازلي للصلاة ومواقيت الصلوات الخمس وتذكيرات الذكر وإعداداتها الخاصة.',
  'Prayer times, Quran, Qibla and more in your SalahNest desktop app.': 'مواقيت الصلاة والقرآن والقبلة والمزيد في تطبيق سلاحنست.',
  'Dhikr Capsule': 'كبسولة الذكر',
  'Installed': 'المثبّت', 'Latest': 'الأحدث', 'Not installed': 'غير مثبّت', 'Up to date': 'محدّث', 'Update available': 'تحديث متاح',
  'Checking': 'جارٍ التحقق', 'Could not check': 'تعذّر التحقق', 'Installed (version unknown)': 'مثبّت (الإصدار غير معروف)',
  'Install': 'تثبيت', 'Update': 'تحديث', 'Open': 'فتح', 'Retry': 'إعادة المحاولة', 'Reinstall': 'إعادة التثبيت', 'Open folder': 'فتح المجلد', 'Releases': 'الإصدارات',
  'What is new': 'ما الجديد', 'Not installed yet': 'غير مثبّت بعد', 'Unknown': 'غير معروف', 'Checking GitHub': 'جارٍ التحقق من GitHub',
  'Could not detect installed apps': 'تعذّر الكشف عن التطبيقات المثبتة',
  'Detecting': 'جارٍ الكشف', 'Detecting installed apps…': 'جارٍ الكشف عن التطبيقات المثبتة…',
  'Could not confirm installed versions': 'تعذّر تأكيد الإصدارات المثبتة',
  'Refresh to check again.': 'حدّث الصفحة لإعادة التحقق.',
  'Could not verify all updates': 'تعذّر التحقق من كل التحديثات',
  'Pre-release': 'إصدار تجريبي', 'Unsigned installer: Windows SmartScreen may warn. Choose More info, then Run anyway.': 'المُثبّت غير موقّع: قد يعرض Windows تحذير SmartScreen. اختر مزيد من المعلومات ثم تشغيل على أي حال.',
  'Ready.': 'جاهز.', 'Update all': 'تحديث الكل', 'Everything is up to date': 'كل شيء محدّث', 'Checking for updates': 'جارٍ التحقق من التحديثات',
  'Could not reach GitHub': 'تعذّر الوصول إلى GitHub', 'Nothing installed yet': 'لا يوجد شيء مثبّت بعد',
  'Checked': 'آخر تحقق', 'just now': 'الآن', 'Preview mode: network, installers, app launches, startup and tray actions are disabled.': 'وضع المعاينة: الشبكة والتثبيت وتشغيل التطبيقات وبدء التشغيل وعلبة النظام معطّلة.',
  'Windows only: the installer can only run on Windows.': 'يعمل المُثبّت على Windows فقط.'
};

function t(key, vars) {
  let out = state.language === 'ar' ? (ar[key] || key) : key;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replace(`{${k}}`, v);
  return out;
}

/* ---------- versions ---------- */
function parseVer(text) {
  const m = String(text || '').match(/\d+(?:\.\d+){1,3}/);
  if (!m) return null;
  const parts = m[0].split('.').map(Number);
  while (parts.length < 4) parts.push(0);
  return parts;
}
function cmpVer(a, b) {
  const x = parseVer(a), y = parseVer(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 4; i += 1) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}
function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return '';
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}
function fmtDate(ms) {
  if (!ms) return '';
  try { return new Date(ms).toLocaleDateString(state.language === 'ar' ? 'ar' : 'en', { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return ''; }
}
function cleanNotes(text) {
  return String(text || '').replace(/\r/g, '').replace(/^#{1,6}\s*/gm, '').replace(/\*\*/g, '').replace(/`/g, '').trim().slice(0, 1200);
}

/* ---------- model ---------- */
function appFor(kind) { return state.apps.find(a => a.Kind === kind) || {}; }
function infoFor(kind) { return state.releases ? state.releases[kind] : null; }

function statusOf(def) {
  const app = appFor(def.kind);
  const info = infoFor(def.kind);
  const release = info?.Release || null;
  const installed = Boolean(app.ExecutablePath);
  const known = installed && Boolean(parseVer(app.Version));
  const progress = state.progress[def.kind];
  const working = progress && BUSY_PHASES.includes(progress.Phase);
  let key, tone, action;
  if (working) { key = progress.Phase === 'CHECKING' ? 'Checking' : progress.Phase === 'DOWNLOADING' ? 'Downloading' : progress.Phase === 'VERIFYING' ? 'Verifying' : 'Installing'; tone = 'info busy'; action = null; }
  else if (state.data?.discoveryError) { key = 'Could not check'; tone = 'warn'; action = installed ? 'open' : null; }
  else if (state.data?.discoveryPending && !state.apps.length) { key = 'Detecting'; tone = 'info busy'; action = null; }
  else if (!info && !state.data?.reviewMode) { key = installed ? 'Installed' : 'Checking'; tone = installed ? 'ok' : 'info busy'; action = installed ? 'open' : null; }
  else if (!release && info?.Error) { key = installed ? 'Installed' : 'Could not check'; tone = installed ? 'ok' : 'err'; action = installed ? 'open' : 'retry'; }
  else if (!installed) { key = 'Not installed'; tone = ''; action = release ? 'install' : 'retry'; }
  else if (!known) { key = 'Installed (version unknown)'; tone = 'ok'; action = 'open'; }
  else if (release && cmpVer(release.Version, app.Version) > 0) { key = 'Update available'; tone = 'warn'; action = 'update'; }
  else { key = 'Up to date'; tone = 'ok'; action = 'open'; }
  return { app, info, release, installed, known, working, discovering: Boolean(state.data?.discoveryPending && !state.apps.length), key, tone, action };
}

/* ---------- render ---------- */
const extra = { Downloading: 'Downloading', Verifying: 'Verifying', Installing: 'Installing' };
const arExtra = { Downloading: 'جارٍ التنزيل', Verifying: 'جارٍ التحقق', Installing: 'جارٍ التثبيت' };
function label(key) { return state.language === 'ar' && arExtra[key] ? arExtra[key] : (extra[key] ? key : t(key)); }

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

function factCell(title, value, sub) {
  const dl = el('div', 'fact');
  dl.append(el('dt', null, title));
  const dd = el('dd');
  if (value === null) dd.append(el('span', 'skeleton')); else dd.textContent = value;
  dl.append(dd);
  if (sub) dl.append(el('small', null, sub));
  return dl;
}

function buildCard(def) {
  const s = statusOf(def);
  const card = el('article', state.animated ? 'card still' : 'card');
  card.dataset.kind = def.kind;
  card.dataset.search = `${def.name} ${def.terms}`.toLowerCase();

  const head = el('div', 'card-head');
  const logo = el('div', 'logo'); const img = el('img'); img.src = def.logo; img.alt = ''; logo.append(img);
  const title = el('div', 'card-title');
  title.append(el('h2', null, state.language === 'ar' && def.kind === 'DhikrCapsuleWpf' ? t('Dhikr Capsule') : def.name), el('p', null, t(def.desc)));
  const pill = el('span', `pill ${s.tone}`, label(s.key));
  head.append(logo, title, pill);
  card.append(head);

  const facts = el('dl', 'facts');
  facts.style.margin = '0';
  const installedVal = s.discovering ? null : s.installed ? (s.known ? `v${appFor(def.kind).Version}` : t('Unknown')) : state.data?.discoveryError ? t('Unknown') : t('Not installed yet');
  facts.append(factCell(t('Installed'), installedVal, s.discovering ? t('Detecting installed apps…') : ''));
  const rel = s.release;
  if (!s.info && !state.data?.reviewMode) facts.append(factCell(t('Latest'), null, t('Checking GitHub')));
  else if (rel) facts.append(factCell(t('Latest'), `v${rel.Version}`, [fmtDate(rel.PublishedAt), fmtSize(rel.Size) && `\u2066${fmtSize(rel.Size)}\u2069`, rel.IsPrerelease ? t('Pre-release') : ''].filter(Boolean).join(' · ')));
  else facts.append(factCell(t('Latest'), t('Unknown'), ''));
  card.append(facts);

  const prog = state.progress[def.kind];
  if (s.working || (prog && prog.Phase === 'ERROR')) {
    const wrap = el('div', 'progress');
    if (s.working) {
      const track = el('div', 'track'); const fill = el('div', 'fill');
      const indeterminate = prog.Phase === 'CHECKING' || (prog.Phase === 'DOWNLOADING' && !prog.Percent);
      fill.classList.toggle('indeterminate', indeterminate);
      fill.style.width = `${Math.max(0, Math.min(100, Number(prog.Percent) || 0))}%`;
      track.append(fill); wrap.append(track);
    }
    wrap.append(el('div', 'progress-label', prog.Message || ''));
    card.append(wrap);
  }
  const error = state.errors[def.kind] || (s.info?.Error && !rel ? s.info.Error : '');
  if (error && !s.working) {
    const n = el('div', 'notice err'); n.append(el('span', null, error)); card.append(n);
  } else if (s.info?.Stale && s.info.Error && !s.working) {
    const n = el('div', 'notice warn'); n.append(el('span', null, s.info.Error)); card.append(n);
  }
  if (rel && (s.action === 'install' || s.action === 'update')) {
    card.append(Object.assign(el('div', 'notice'), {}).appendChild(el('span', null, t('Unsigned installer: Windows SmartScreen may warn. Choose More info, then Run anyway.'))).parentNode);
  }

  const notes = rel ? cleanNotes(rel.Notes) : '';
  if (notes) {
    const d = el('details', 'notes'); d.dataset.kind = def.kind;
    if (state.openNotes?.[def.kind]) d.open = true;
    d.addEventListener('toggle', () => { state.openNotes = state.openNotes || {}; state.openNotes[def.kind] = d.open; });
    d.append(el('summary', null, t('What is new')), el('pre', 'notes-body', notes));
    card.append(d);
  }

  const actions = el('div', 'card-actions');
  const locked = state.busy || Boolean(state.data?.reviewMode);
  const mk = (cls, text, action, disabled) => { const b = el('button', `btn ${cls}`, text); b.dataset.action = action; b.dataset.kind = def.kind; b.disabled = Boolean(disabled); return b; };
  const ver = rel ? ` v${rel.Version}` : '';
  if (s.action === 'install') actions.append(mk('primary', `${t('Install')}${ver}`, 'install', locked));
  else if (s.action === 'update') actions.append(mk('primary', `${t('Update')}${ver}`, 'install', locked));
  else if (s.action === 'open') actions.append(mk('primary', t('Open'), 'open', state.data?.reviewMode));
  else if (s.action === 'retry') actions.append(mk('primary', t('Retry'), 'retry', state.busy));
  if (!rel && s.info?.Error && s.installed) actions.append(mk('', t('Retry'), 'retry', state.busy));
  if (s.installed) actions.append(mk('', t('Open folder'), 'folder', false));
  if (s.known && s.action === 'open' && rel && cmpVer(rel.Version, s.app.Version) === 0 && !s.info?.Error) actions.append(mk('', t('Reinstall'), 'install', locked));
  actions.append(el('span', 'spacer'));
  actions.append(mk('', t('Releases'), 'release', Boolean(state.data?.reviewMode)));
  card.append(actions);

  if (s.app.ExecutablePath) card.append(Object.assign(el('div', 'card-path', s.app.ExecutablePath), { title: s.app.ExecutablePath }));
  return card;
}

function renderSummary() {
  const dot = byId('summaryDot');
  dot.className = 'summary-dot';
  let title, detail = '';
  const updates = APPS.filter(def => statusOf(def).action === 'update');
  const anyBusy = APPS.some(def => statusOf(def).working) || state.checking;
  const infos = state.releases ? Object.values(state.releases) : [];
  const failed = infos.length && infos.every(i => i.Error && !i.Release);
  const installedCount = state.apps.filter(a => a.ExecutablePath).length;
  const unknownInstalled = APPS.filter(def => { const a = appFor(def.kind); return Boolean(a.ExecutablePath) && !parseVer(a.Version); });
  const active = Object.values(state.progress).find(p => BUSY_PHASES.includes(p.Phase) && p.Phase !== 'CHECKING');
  if (active) { title = active.Message || t('Checking for updates'); dot.classList.add('busy'); detail = ' '; }
  else if (anyBusy) { title = t('Checking for updates'); dot.classList.add('busy'); }
  else if (state.data?.discoveryError) { title = t('Could not detect installed apps'); dot.classList.add('warn'); detail = t('Refresh to check again.'); }
  else if (state.data?.discoveryPending) { title = t('Detecting installed apps…'); dot.classList.add('busy'); }
  else if (!state.releases && !state.data?.reviewMode) { title = t('Checking for updates'); dot.classList.add('busy'); }
  else if (failed) { title = t('Could not reach GitHub'); dot.classList.add('err'); detail = infos[0].Error; }
  else if (updates.length) { title = updates.length === 1 ? `1 ${t('Update available').toLowerCase()}` : `${updates.length} ${t('Update available').toLowerCase()}`; dot.classList.add('warn'); detail = updates.map(def => `${def.name} v${appFor(def.kind).Version} → v${infoFor(def.kind).Release.Version}`).join('  ·  '); }
  else if (unknownInstalled.length) { title = t('Could not confirm installed versions'); dot.classList.add('warn'); detail = t('Refresh to check again.'); }
  else if (state.apps.some(a => a.ExecutablePath && (!state.releases?.[a.Kind]?.Release || state.releases[a.Kind].Error))) { title = t('Could not verify all updates'); dot.classList.add('warn'); detail = t('Refresh to check again.'); }
  else if (!installedCount) { title = t('Nothing installed yet'); }
  else { title = t('Everything is up to date'); dot.classList.add('ok'); }
  const times = infos.map(i => Date.parse(i.CheckedAt || '')).filter(Number.isFinite);
  if (times.length && !detail) { const mins = Math.round((Date.now() - Math.max(...times)) / 60000); detail = `${t('Checked')}: ${mins < 1 ? t('just now') : new Date(Math.max(...times)).toLocaleTimeString(state.language === 'ar' ? 'ar' : 'en', { hour: '2-digit', minute: '2-digit' })}`; }
  byId('summaryTitle').textContent = title;
  byId('summaryDetail').textContent = detail;

  const btn = byId('updateAllButton');
  btn.hidden = updates.length < 2;
  btn.className = 'btn primary';
  btn.textContent = `${t('Update all')} (${updates.length})`;
  btn.disabled = state.busy || Boolean(state.data?.reviewMode);
}

function renderCards() {
  const grid = byId('cards');
  const query = byId('searchInput').value.trim().toLowerCase();
  grid.replaceChildren();
  let visible = 0;
  for (const def of APPS) {
    const card = buildCard(def);
    const match = !query || card.dataset.search.includes(query);
    if (match) { grid.append(card); visible += 1; }
  }
  byId('noMatches').hidden = visible !== 0;
  if (visible) state.animated = true;
  renderSummary();
  byId('refreshButton').disabled = Boolean(state.busy || state.data?.reviewMode);
  byId('settingsVersion').textContent = `v${state.data?.version || ''}`;
  byId('hubVersion').textContent = `Setup Hub ${state.data?.version || ''}`;
  if (state.data?.reviewMode) setGlobalStatus(t('Preview mode: network, installers, app launches, startup and tray actions are disabled.'), 'STATUS');
}

function setGlobalStatus(message, phase = 'STATUS', recovery = null) {
  byId('globalStatus').textContent = message || t('Ready.');
  byId('globalStatus').title = message || '';
  const canRecover = Boolean(recovery?.Available);
  byId('statusRecovery').hidden = !canRecover;
  byId('statusLed').classList.toggle('busy', BUSY_PHASES.includes(phase));
  byId('statusLed').classList.toggle('error', phase === 'ERROR');
  state.busy = BUSY_PHASES.includes(phase);
  document.body.classList.toggle('busy', state.busy);
}

function showToast(message, error = false) {
  const e = byId('toast');
  e.textContent = message || '';
  e.classList.toggle('error-toast', Boolean(error));
  e.hidden = !message;
  if (state.toastTimer) clearTimeout(state.toastTimer);
  if (message) state.toastTimer = setTimeout(() => { e.hidden = true; }, 5500);
}

/* ---------- appearance ---------- */
function applyAppearance(settings) {
  const root = document.documentElement;
  const theme = settings?.Theme || 'System';
  const dark = theme === 'Dark' || (theme === 'System' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = theme.toLowerCase();
  root.dataset.resolved = dark ? 'dark' : 'light';
  root.dataset.density = (settings?.Density || 'Comfortable').toLowerCase();
}

function applyLanguage(mode) {
  const selected = mode || state.data?.settings?.Language || 'Auto';
  state.language = selected === 'Arabic' ? 'ar' : selected === 'English' ? 'en' : (String(navigator.language || '').toLowerCase().startsWith('ar') ? 'ar' : 'en');
  document.documentElement.lang = state.language;
  document.documentElement.dir = state.language === 'ar' ? 'rtl' : 'ltr';
  for (const e of document.querySelectorAll('[data-i18n]')) e.textContent = t(e.getAttribute('data-i18n'));
  for (const e of document.querySelectorAll('[data-i18n-placeholder]')) e.placeholder = t(e.getAttribute('data-i18n-placeholder'));
  for (const e of document.querySelectorAll('[data-i18n-title]')) { const v = t(e.getAttribute('data-i18n-title')); e.title = v; e.setAttribute('aria-label', v); }
  renderCards();
}

/* ---------- settings ---------- */
function populateSettings() {
  const s = state.draft || state.data?.settings || {};
  byId('themeSelect').value = s.Theme || 'System';
  byId('densitySelect').value = s.Density || 'Comfortable';
  byId('languageSelect').value = s.Language || 'Auto';
  byId('scheduleSelect').value = s.UpdateCheckMode || 'Automatically';
  byId('autoInstallCheck').checked = s.AutoDownloadInstall !== false;
  byId('askPermissionCheck').checked = Boolean(s.AskPermission);
  byId('notifyCheck').checked = s.NotifyUpdates !== false;
  byId('prereleaseCheck').checked = Boolean(s.IncludePrereleases);
  byId('defaultFolderInput').value = s.DefaultInstallFolder || state.data?.defaultInstallFolder || '';
  byId('keepTrayCheck').checked = s.KeepInTray !== false;
  byId('startLoginCheck').checked = Boolean(s.StartOnLogin);
  const review = Boolean(state.data?.reviewMode);
  byId('keepTrayCheck').disabled = review; byId('startLoginCheck').disabled = review;
}
function readSettingsForm() {
  return {
    ...state.data.settings,
    Theme: byId('themeSelect').value, Density: byId('densitySelect').value, Language: byId('languageSelect').value,
    UpdateCheckMode: byId('scheduleSelect').value,
    AutoDownloadInstall: byId('autoInstallCheck').checked, AskPermission: byId('askPermissionCheck').checked,
    NotifyUpdates: byId('notifyCheck').checked, IncludePrereleases: byId('prereleaseCheck').checked,
    DefaultInstallFolder: byId('defaultFolderInput').value.trim(),
    KeepInTray: byId('keepTrayCheck').checked, StartOnLogin: byId('startLoginCheck').checked
  };
}
function openSettings() {
  state.draft = { ...state.data.settings };
  populateSettings();
  byId('settingsOverlay').hidden = false;
  byId('themeSelect').focus();
}
function closeSettings() {
  byId('settingsOverlay').hidden = true;
  state.draft = null;
  applyAppearance(state.data?.settings);
  applyLanguage(state.data?.settings?.Language || 'Auto');
  byId('settingsButton').focus();
}
async function saveSettings(andQuit = false) {
  if (!byId('defaultFolderInput').value.trim()) { showToast(t('Please choose a valid install folder.'), true); return false; }
  try {
    const before = state.data.settings.IncludePrereleases;
    const next = await window.hub.saveSettings(readSettingsForm());
    refreshState(next);
    byId('settingsOverlay').hidden = true;
    state.draft = null;
    applyAppearance(next.settings);
    applyLanguage(next.settings.Language);
    if (before !== next.settings.IncludePrereleases) void loadReleases(true);
    if (andQuit) await window.hub.quit();
    return true;
  } catch (error) { showToast(error.message || String(error), true); return false; }
}

/* ---------- data ---------- */
function refreshState(data) {
  if (!data) return;
  state.data = data;
  state.apps = data.apps || [];
  applyAppearance(data.settings);
  if (!byId('settingsOverlay').hidden) populateSettings();
  renderCards();
}

async function loadReleases(force) {
  if (state.data?.reviewMode) return;
  state.checking = true; renderCards();
  try { state.releases = await window.hub.getReleases(force); }
  catch (error) { showToast(error.message || String(error), true); }
  finally { state.checking = false; renderCards(); }
}

function applyProgress(progress) {
  if (!progress) return;
  const message = String(progress.Message || '');
  setGlobalStatus(message, progress.Phase || 'STATUS', progress.Recovery || null);
  const phase = progress.Phase || '';
  if (progress.Kind) {
    if (phase === 'COMPLETE') delete state.progress[progress.Kind];
    else state.progress[progress.Kind] = progress;
    if (phase === 'ERROR') state.errors[progress.Kind] = message; else if (phase !== 'STATUS') delete state.errors[progress.Kind];
  } else if (!BUSY_PHASES.includes(phase)) {
    // A global finish (no app kind) always clears per-card progress so nothing can stay stuck.
    for (const key of Object.keys(state.progress)) if (state.progress[key].Phase !== 'ERROR') delete state.progress[key];
  }
  if (phase === 'ERROR') showToast(message, true);
  else if (['COMPLETE', 'SKIPPED', 'UPDATES_FOUND'].includes(phase)) showToast(message, false);
  renderCards();
}

async function runAction(action, kind) {
  try {
    if (action === 'release') { const url = infoFor(kind)?.Release?.ReleaseUrl; await window.hub.openRelease(kind, url); }
    else if (action === 'folder') await window.hub.openFolder(kind);
    else if (action === 'open') await window.hub.openApp(kind);
    else if (action === 'retry') { delete state.errors[kind]; await loadReleases(true); }
    else if (action === 'install') { delete state.errors[kind]; refreshState(await window.hub.installLatest(kind)); void loadReleases(true); }
  } catch (error) { state.errors[kind] = error.message || String(error); showToast(state.errors[kind], true); renderCards(); }
}

async function updateAll() {
  for (const def of APPS) {
    if (statusOf(def).action === 'update') { await runAction('install', def.kind); if (state.errors[def.kind]) break; }
  }
}

/* ---------- init ---------- */
async function init() {
  window.hub.onProgress(applyProgress);
  window.hub.onStateUpdated(data => refreshState(data));
  window.hub.onReleases(infos => { state.releases = infos; renderCards(); });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyAppearance(state.data?.settings));

  byId('cards').addEventListener('click', event => {
    const b = event.target.closest('button[data-action]');
    if (b && !b.disabled) void runAction(b.dataset.action, b.dataset.kind);
  });
  byId('refreshButton').addEventListener('click', async () => {
    try { const updated = await window.hub.refresh(); refreshState(updated); } catch (error) { showToast(error.message, true); }
  });
  byId('updateAllButton').addEventListener('click', () => void updateAll());
  byId('openInstallerButton').addEventListener('click', async () => { try { await window.hub.openRetainedInstaller(); } catch (e) { showToast(e.message || String(e), true); } });
  byId('openInstallerFolderButton').addEventListener('click', async () => { try { await window.hub.openRetainedInstallerFolder(); } catch (e) { showToast(e.message || String(e), true); } });
  byId('settingsButton').addEventListener('click', openSettings);
  byId('closeSettingsButton').addEventListener('click', closeSettings);
  byId('cancelSettingsButton').addEventListener('click', closeSettings);
  byId('saveSettingsButton').addEventListener('click', () => void saveSettings(false));
  byId('quitHubButton').addEventListener('click', () => void saveSettings(true));
  byId('settingsOverlay').addEventListener('click', event => { if (event.target === byId('settingsOverlay')) closeSettings(); });
  byId('themeSelect').addEventListener('change', () => applyAppearance({ ...state.data.settings, Theme: byId('themeSelect').value, Density: byId('densitySelect').value }));
  byId('densitySelect').addEventListener('change', () => applyAppearance({ ...state.data.settings, Theme: byId('themeSelect').value, Density: byId('densitySelect').value }));
  byId('languageSelect').addEventListener('change', () => { state.draft = readSettingsForm(); applyLanguage(byId('languageSelect').value); populateSettings(); });
  byId('browseFolderButton').addEventListener('click', async () => { const f = await window.hub.browseFolder(); if (f) byId('defaultFolderInput').value = f; });
  byId('useDefaultFolderButton').addEventListener('click', () => { byId('defaultFolderInput').value = state.data.defaultInstallFolder; });
  byId('searchInput').addEventListener('input', renderCards);
  byId('clearSearchButton').addEventListener('click', () => { byId('searchInput').value = ''; renderCards(); byId('searchInput').focus(); });
  const setView = view => {
    state.view = view;
    byId('cards').classList.toggle('list', view === 'list');
    for (const [id, v] of [['gridButton', 'grid'], ['listButton', 'list']]) { byId(id).classList.toggle('active', v === view); byId(id).setAttribute('aria-pressed', String(v === view)); }
  };
  byId('gridButton').addEventListener('click', () => setView('grid'));
  byId('listButton').addEventListener('click', () => setView('list'));

  document.addEventListener('keydown', event => {
    const inField = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    if (event.key === 'Escape') {
      if (!byId('settingsOverlay').hidden) closeSettings();
      else if (byId('searchInput').value) { byId('searchInput').value = ''; renderCards(); }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); byId('searchInput').focus(); byId('searchInput').select(); }
    else if ((event.ctrlKey || event.metaKey) && event.key === ',') { event.preventDefault(); if (byId('settingsOverlay').hidden) openSettings(); }
    else if (event.key === 'F5' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r')) { event.preventDefault(); if (!byId('refreshButton').disabled) byId('refreshButton').click(); }
    else if (event.key === '/' && !inField) { event.preventDefault(); byId('searchInput').focus(); }
  });

  const data = await window.hub.getState();
  refreshState(data);
  applyLanguage(data.settings?.Language || 'Auto');
  setGlobalStatus(data.reviewMode ? t('Preview mode: network, installers, app launches, startup and tray actions are disabled.') : t('Ready.'), 'STATUS');
  void loadReleases(false);
}

void init().catch(error => {
  byId('globalStatus').textContent = error?.message || String(error);
  byId('statusLed').classList.add('error');
});
