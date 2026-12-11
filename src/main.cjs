const { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, screen, nativeImage, dialog } = require('electron');
const { spawn, execFile } = require('node:child_process');
const { createInterface } = require('node:readline');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createQuotaWindow, startQuotaProbe, stopQuotaProbe, refreshQuotaProbe } = require('./quota.cjs');
const {
  mergeQuotaReadings,
  probeLiveHostStep,
  readGrokClientQuota,
  readLocalStepState,
  readTodayUsageStats,
} = require('./grok-local-telemetry.cjs');
const { HistoryStack, deepClone } = require('./history.cjs');
const { Skin, resolveWallpaperMedia, checkWallpaperEngineRunning } = require('./skin.cjs');
const { getActiveWallpaperEngineItem, listWorkshopWallpapers, locateWallpaperEngine } = require('./wallpaper-engine.cjs');
const {
  defaultPresetFor,
  importWallpaper,
  listWallpapers,
  nextWallpaperId,
  pickPreset,
  readWallpaperDataUri,
  removeWallpaper,
  resolveWallpaperPath,
} = require('./wallpapers.cjs');
const {
  findHostExecutable,
  hasShortcutBackup,
  installShortcutLink,
  launchHost: launchHostWithDebug,
  restartHostWithDebug,
  restoreShortcutLink,
} = require('./host-connect.cjs');

const { checkUpdate, downloadUpdate } = require('./suite-update.cjs');
const isMac = process.platform === 'darwin';
const currentVersion = require('../package.json').version;
let updateWindow, availableUpdate, pendingUpdateCheck, updateBusy, installerFile;
let hostRecoveryPending = false;
const hostRecoveryAttempts = new Map();

function findSuiteUpdate(manual = false) {
  if (isMac || exiting || (!manual && settings.muteSuiteUpdates)) return;
  if (updateWindow && !updateWindow.isDestroyed()) {
    if (manual) updateWindow.focus();
    return;
  }
  if (pendingUpdateCheck || updateBusy) return;
  pendingUpdateCheck = checkUpdate(currentVersion).then(update => {
    if (exiting || (!manual && (settings.muteSuiteUpdates || update?.version === settings.skippedSuiteVersion))) return;
    if (!update) {
      if (manual) dialog.showMessageBox({ message: '当前已是最新版本。' });
      return;
    }
    availableUpdate = update;
    updateWindow = makeWindow({ width: 500, height: 300, resizable: false, minimizable: false,
      backgroundColor: '#271a2d', title: 'Grok 套件更新', show: false }, 'suite-update.html');
    updateWindow.once('ready-to-show', () => updateWindow?.show());
    updateWindow.on('closed', () => { updateWindow = null; });
  }).catch(error => {
    if (manual) dialog.showMessageBox({ type: 'warning', message: '检查更新失败', detail: error.message });
  }).finally(() => { pendingUpdateCheck = null; });
}

async function handleUpdateChoice(choice) {
  if (updateBusy || !availableUpdate) return;
  if (choice === 'skip' || choice === 'mute') {
    if (choice === 'skip') settings.skippedSuiteVersion = availableUpdate.version;
    else settings.muteSuiteUpdates = true;
    save();
    updateWindow?.close();
    return;
  }
  if (choice !== 'install') return;
  updateBusy = true;
  try {
    installerFile = await downloadUpdate(availableUpdate);
    app.quit();
  } catch (error) {
    return error.message;
  } finally {
    updateBusy = false;
  }
}

function trackHostUpgrade(detail) {
  const version = detail?.version;
  if (!settings.skin || exiting || process.platform !== 'win32') return;
  if (detail.applied && settings.lastSkinnedHostVersion !== version) {
    settings.lastSkinnedHostVersion = version;
    try { save(); } catch (error) { logLife('host-version-save-failed', error.code || 'error'); }
  } else if (detail?.needsRestart && detail.pid && !hostRecoveryPending && !hostRecoveryAttempts.has(detail.pid)) {
    hostRecoveryAttempts.set(detail.pid, Date.now());
    if (hostRecoveryAttempts.size > 32) hostRecoveryAttempts.delete(hostRecoveryAttempts.keys().next().value);
    hostRecoveryPending = true;
    skinStatus = '正在恢复 Grok Bot 壁纸连接…';
    restartHostWithDebug(host, runtimePort).then(({ exe }) => {
      host = exe;
      skin?.start({ fast: true });
    }).catch(error => {
      skinStatus = error.message;
      publish();
    }).finally(() => { hostRecoveryPending = false; });
  }
}

const assets = path.join(__dirname, '../assets');
let host = findHostExecutable(process.env.GROK_BOT_EXE);
const runtimePort = 9239;
const args = process.argv;
const mode = args.includes('--skin-only') ? 'skin' : (args.includes('--widget-only') || args.includes('--autostart')) ? 'widget' : 'suite';
const defaults = {
  follow: true,
  top: true,
  motion: true,
  sound: true,
  soundRevision: 1,
  size: 250,
  wall: 'we:auto',
  fallbackWall: 'Character-Atlas.png',
  linkWallpaperEngine: true,
  weOnlyWhenRunning: false,
  weLinkedOnce: true,
  skin: true,
  fit: 'cover',
  positionX: 50,
  positionY: 50,
  zoom: 1,
  edgeInset: 0,
  blur: 14,
  wallpaperBlurPx: 0,
  wallpaperOpacity: 100,
  opacity: 54,
  sidebarOpacity: 0,
  sidebarTransparent: true,
  messageStyle: 'dark-tint',
  composerStyle: 'liquid',
  lazyUiV1: true,
  lazyUiV2: true,
  scrim: 26,
  previewTone: 'dark',
  favorites: [],
  wallPresets: {},
  x: null,
  y: null,
  desktopDock: '',
  hostDock: 'right',
  hostOffsetX: null,
  hostOffsetY: null,
  volume: 60,
  manualQuota: false,
  quotaCurrent: 0,
  quotaWeek: 0,
  launchAtLogin: false,
};

let settings;
let widget;
let panel;
let quotaWindow;
let accountQuota;
let webQuota;
let localUsage = null;
let recentStep = null;
let telemetryTimer;
let lastTelemetryKey = '';
let crashWindowStarted = 0;
let rendererCrashes = 0;
let quotaStatus = '';
let quotaMessage = '';
let helper;
let followerRestart;
let tray;
let skin;
let info = { available: false };
let skinStatus = '等待 Grok Bot 调试连接';
let compact = true;
let pass = false;
let hitCapture = true;
let hitCursor = 'default';
let cursorHook;
let hitTimer;
let widgetFocusable = false;
let cursorHooked = false;
let exiting = false;
let drag = null;
let side = 'right';
let activeDock = '';
let glideTimer;
let collapseTimer;
let bubbleClosing = false;
let awaySince = 0;
let cursorTimer;
let reveal = true;
let settingPath;
let userWallDir;
let shortcutPatched = false;
const history = new HistoryStack(60, 800);
const icon = nativeImage.createFromPath(path.join(assets, '08-抱X斧小Grok.png')).resize({ width: 32, height: 32 });
app.setName('Grok Desktop Suite');

let cachedWorkshopItems = [];
let cachedActiveWe = null;

async function refreshWallpaperEngineCache() {
  try {
    const active = await getActiveWallpaperEngineItem();
    cachedActiveWe = active;
    if (active.workshopDir) {
      cachedWorkshopItems = listWorkshopWallpapers(active.workshopDir);
    } else {
      const loc = await locateWallpaperEngine();
      cachedWorkshopItems = loc.workshopDir ? listWorkshopWallpapers(loc.workshopDir) : [];
    }
  } catch {
    cachedActiveWe = null;
    cachedWorkshopItems = [];
  }
}

function loadSettings() {
  settingPath = path.join(app.getPath('userData'), 'settings.json');
  userWallDir = path.join(app.getPath('userData'), 'wallpapers');
  try {
    const saved = JSON.parse(fs.readFileSync(settingPath, 'utf8'));
    if (!saved.soundRevision && saved.sound === false) delete saved.sound;
    const merged = { ...defaults, ...saved };
    if (!Array.isArray(merged.favorites)) merged.favorites = [];
    if (!merged.wallPresets || typeof merged.wallPresets !== 'object') merged.wallPresets = {};
    if (!saved.weLinkedOnce) {
      merged.fallbackWall = saved.wall && !String(saved.wall).startsWith('we:') ? saved.wall : 'Character-Atlas.png';
      merged.wall = 'we:auto';
      merged.linkWallpaperEngine = true;
      merged.sidebarTransparent = true;
      merged.sidebarOpacity = 0;
      merged.weLinkedOnce = true;
    }
    if (!saved.lazyUiV1) {
      merged.messageStyle = 'dark-tint';
      merged.composerStyle = 'liquid';
      merged.sidebarTransparent = true;
      merged.sidebarOpacity = 0;
      if (merged.opacity < 35) merged.opacity = 54;
      merged.lazyUiV1 = true;
    }
    if (!saved.lazyUiV2) {
      merged.fit = String(merged.wall || '').startsWith('we:') ? 'cover' : 'contain';
      merged.zoom = 1;
      merged.edgeInset = 0;
      merged.lazyUiV2 = true;
      for (const key of Object.keys(merged.wallPresets)) {
        if (merged.wallPresets[key] && typeof merged.wallPresets[key] === 'object') {
          merged.wallPresets[key].fit = key.startsWith('we:') ? 'cover' : 'contain';
          merged.wallPresets[key].zoom = 1;
          merged.wallPresets[key].edgeInset = 0;
          if ((merged.wallPresets[key].opacity ?? 100) < 35) merged.wallPresets[key].opacity = 54;
        }
      }
    }
    return merged;
  } catch {
    return { ...defaults, favorites: [], wallPresets: {} };
  }
}

function save() {
  fs.mkdirSync(path.dirname(settingPath), { recursive: true });
  const temporary = settingPath + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(settings, null, 2));
  fs.renameSync(temporary, settingPath);
}

function toFileUrl(filePath) {
  try {
    return filePath && fs.existsSync(filePath) ? pathToFileURL(filePath).href : '';
  } catch {
    return '';
  }
}

function getWallList() {
  const favSet = new Set(Array.isArray(settings?.favorites) ? settings.favorites : []);
  const localItems = listWallpapers(assets, userWallDir, settings?.favorites).map(item => ({
    ...item,
    source: 'local',
    thumbUrl: toFileUrl(resolveWallpaperPath(item.id, assets, userWallDir)),
  }));

  const weAutoTitle = cachedActiveWe?.available
    ? `自动跟随 WE：${cachedActiveWe.title}`
    : '自动跟随 Wallpaper Engine（未检测到则用本地）';
  const weAutoItem = {
    id: 'we:auto',
    label: weAutoTitle,
    tone: 'dark',
    builtin: true,
    source: 'wallpaper-engine',
    kind: cachedActiveWe?.kind || 'image',
    thumbUrl: toFileUrl(cachedActiveWe?.previewPath || cachedActiveWe?.mediaPath),
    favorite: favSet.has('we:auto'),
  };

  const workshopItems = cachedWorkshopItems.map(w => {
    const tag = w.kind === 'video' ? '视频' : w.isPreviewFallback ? '场景' : '图片';
    return {
      id: w.id,
      label: w.label,
      tag,
      tone: 'dark',
      builtin: true,
      source: 'wallpaper-engine',
      kind: w.kind,
      thumbUrl: toFileUrl(w.previewPath || w.mediaPath),
      favorite: favSet.has(w.id),
    };
  });

  return [...localItems, weAutoItem, ...workshopItems];
}

function selectWallpaper(nextId) {
  const list = getWallList();
  const target = list.find(item => item.id === nextId);
  if (!target) return false;
  if (settings.wall && settings.wall !== nextId) {
    settings.wallPresets[settings.wall] = pickPreset(settings);
  }
  const savedPreset = settings.wallPresets[nextId];
  const basePreset = defaultPresetFor(target.tone, target.source);
  Object.assign(settings, basePreset, savedPreset || {}, { wall: nextId });
  if (nextId === 'we:auto') {
    settings.linkWallpaperEngine = true;
  } else if (!nextId.startsWith('we:')) {
    settings.fallbackWall = nextId;
    settings.linkWallpaperEngine = false;
  }
  return true;
}

let lastMenuKey = '';
let lastFollowKey = '';

function getMenuKey() {
  return JSON.stringify([settings?.skin, settings?.wall, settings?.favorites, settings?.follow, pass, history.canUndo, history.canRedo]);
}

function captureUndoState() {
  return {
    settings: deepClone(settings),
    side,
    activeDock,
  };
}

function restoreUndoState(target) {
  if (!target?.settings) return snapshot();
  const prev = settings;
  const next = deepClone(target.settings);
  settings = { ...defaults, ...next };
  if (!Array.isArray(settings.favorites)) settings.favorites = [];
  if (!settings.wallPresets || typeof settings.wallPresets !== 'object') settings.wallPresets = {};
  side = target.side || side;
  activeDock = target.activeDock ?? '';
  if (prev.launchAtLogin !== settings.launchAtLogin) {
    app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin, path: process.execPath, args: [app.getAppPath(), '--autostart'] });
  }
  save();
  if (widget && !widget.isDestroyed()) {
    if (prev.follow !== settings.follow || (prev.top !== settings.top && !settings.follow)) {
      syncFollower();
    } else if (activeDock) {
      dock(activeDock, false);
    } else {
      const [width, height] = sizeOf();
      const area = activeArea(widget.getBounds());
      const rawX = settings.follow
        ? area.x + (settings.hostOffsetX ?? area.width - width)
        : Number.isInteger(settings.x) ? settings.x : widget.getBounds().x;
      const rawY = settings.follow
        ? area.y + (settings.hostOffsetY ?? area.height - height)
        : Number.isInteger(settings.y) ? settings.y : widget.getBounds().y;
      const [x, y] = constrain(rawX, rawY, width, height, area);
      stopGlide();
      widget.setBounds({ x, y, width, height });
      orient();
      shapeWidget();
    }
    if (prev.size !== settings.size) resizeWidget(compact);
    reconcile(false);
  }
  skin?.tick();
  publish();
  return snapshot();
}

function performUndo() {
  const res = history.undo(restoreUndoState);
  return { ok: res.ok, canUndo: history.canUndo, canRedo: history.canRedo, state: snapshot() };
}

function performRedo() {
  const res = history.redo(restoreUndoState);
  return { ok: res.ok, canUndo: history.canUndo, canRedo: history.canRedo, state: snapshot() };
}

function snapshot() {
  const wallpapers = getWallList();
  const hostRect = info?.bounds && info.bounds.width > 100 && info.bounds.height > 100
    ? { width: info.bounds.width, height: info.bounds.height }
    : { width: 1040, height: 762 };
  return {
    settings,
    platform: process.platform,
    wallpapers,
    hostRect,
    info,
    accountQuota,
    localUsage,
    recentStep,
    quotaStatus,
    quotaMessage,
    skinStatus,
    skinDetail: skin?.lastDetail || { connected: false, hostRunning: false, needsRestart: false },
    weStatus: skin?.weStatus || { installed: Boolean(cachedActiveWe?.installDir), running: false, activeTitle: cachedActiveWe?.title || null },
    shortcutPatched,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    compact,
    pass,
    mode,
    side,
    activeDock,
    bubbleClosing,
    widgetBounds: widget?.getBounds(),
  };
}

function publish() {
  const snap = snapshot();
  for (const win of [widget, panel]) {
    if (win && !win.isDestroyed()) win.webContents.send('grok-update', snap);
  }
  const nextMenuKey = getMenuKey();
  if (tray && nextMenuKey !== lastMenuKey) {
    lastMenuKey = nextMenuKey;
    tray.setContextMenu(menu());
  }
}

function launchHost() {
  skin?.start({ fast: true });
  launchHostWithDebug(host, runtimePort)
    .then(executable => {
      host = executable;
      if (settings.hostExecutable !== executable) {
        settings.hostExecutable = executable;
        try { save(); } catch (error) { logLife('host-path-save-failed', error.code || 'error'); }
      }
      skin?.start();
      publish();
    })
    .catch(error => {
      skinStatus = error.message;
      publish();
    });
}

function showPanel(section) {
  if (panel && !panel.isDestroyed()) {
    panel.show();
    panel.focus();
    if (section === 'quota') panel.webContents.send('grok-quota-focus');
    return;
  }
  panel = makeWindow(
    { width: 840, height: 820, minWidth: 560, minHeight: 560, backgroundColor: '#251a2b', title: 'Grok 壁纸与挂件' },
    'settings.html'
  );
  if (section === 'quota') panel.webContents.once('did-finish-load', () => panel?.webContents.send('grok-quota-focus'));
  panel.on('closed', () => {
    panel = null;
  });
}

function makeWindow(options, file) {
  const win = new BrowserWindow({
    ...options,
    icon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: file !== 'widget.html',
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.loadFile(path.join(__dirname, file));
  return win;
}

function sizeOf() {
  const scale = settings.size / 250;
  return [Math.round(336 * scale), Math.round(385 * scale)];
}

function initialPosition() {
  const [width, height] = sizeOf();
  const area = screen.getPrimaryDisplay().workArea;
  const point =
    Number.isInteger(settings.x) && Number.isInteger(settings.y)
      ? { x: settings.x, y: settings.y }
      : { x: area.x + area.width - width - 20, y: area.y + area.height - height - 10 };
  const work = screen.getDisplayNearestPoint(point).workArea;
  return [
    Math.min(work.x + work.width - width, Math.max(work.x, point.x)),
    Math.min(work.y + work.height - height, Math.max(work.y, point.y)),
  ];
}

function logLife(stage, extra = '') {
  try {
    fs.appendFileSync(path.join(__dirname, '../test/widget-lifetime.log'), `${new Date().toISOString()} ${stage} ${extra}\n`);
  } catch {}
}

function syncBestQuota() {
  const localQuota = readGrokClientQuota();
  const best = mergeQuotaReadings(webQuota, localQuota);
  if (best && Number.isFinite(best.remaining)) {
    accountQuota = best;
    const old = settings.officialQuota;
    if (
      !old ||
      old.remaining !== best.remaining ||
      old.source !== best.source ||
      best.sampledAt - (old.sampledAt || 0) >= 30000
    ) {
      settings.officialQuota = {
        remaining: best.remaining,
        used: best.used,
        sampledAt: best.sampledAt,
        nextResetMs: best.nextResetMs || null,
        planLabel: best.planLabel || '',
        source: best.source || '',
      };
      try { save(); } catch (error) { logLife('quota-cache-write-failed', error.code || 'error'); }
    }
    if (quotaStatus !== 'refreshing') {
      quotaStatus = 'ok';
      quotaMessage = '';
    }
    return best;
  }
  return null;
}

let refreshingGuardTimer;
function applyOfficialQuota(value, meta = {}) {
  if (value && Number.isFinite(value.remaining)) {
    clearTimeout(refreshingGuardTimer);
    webQuota = value;
    syncBestQuota();
    quotaStatus = 'ok';
    quotaMessage = '';
  } else {
    const best = syncBestQuota();
    if (meta.status === 'refreshing') {
      quotaStatus = 'refreshing';
      quotaMessage = meta.message || '正在刷新额度…';
      clearTimeout(refreshingGuardTimer);
      refreshingGuardTimer = setTimeout(() => {
        if (quotaStatus === 'refreshing' && syncBestQuota()) {
          quotaStatus = 'ok';
          quotaMessage = '';
          publish();
        }
      }, 1600);
    } else if (meta.status) {
      clearTimeout(refreshingGuardTimer);
      if (best && best.source === 'grok-client') {
        quotaStatus = 'ok';
        quotaMessage = '';
      } else {
        quotaStatus = meta.status;
        quotaMessage = meta.message || '';
      }
    }
  }
  publish();
}

async function refreshTelemetry({ includeCdp = false, forcePublish = false } = {}) {
  try {
    localUsage = readTodayUsageStats();
    let step = readLocalStepState();
    if (includeCdp) {
      const liveStep = await probeLiveHostStep(runtimePort, 800);
      if (liveStep) step = liveStep;
    }
    recentStep = step;
    syncBestQuota();
    const key = JSON.stringify([accountQuota, localUsage, recentStep, quotaStatus]);
    if (forcePublish || key !== lastTelemetryKey) {
      lastTelemetryKey = key;
      publish();
    }
  } catch {}
}

function addWidget() {
  if (widget && !widget.isDestroyed()) return;
  widget = null;
  const [width, height] = sizeOf();
  const [x, y] = initialPosition();
  const work = screen.getDisplayNearestPoint({ x, y }).workArea;
  side = x + width / 2 < work.x + work.width / 2 ? 'left' : 'right';
  widget = makeWindow(
    { width, height, x, y, frame: false, transparent: true, resizable: false, skipTaskbar: true, hasShadow: false, focusable: false, show: false },
    'widget.html'
  );
  widget.once('ready-to-show', () => {
    if (!widget || widget.isDestroyed()) return;
    shapeWidget();
    hookWidgetCursor();
    startCursorHook();
    applyMouseIgnore();
    syncFollower();
    reconcile();
    logLife('widget-ready-to-show', `follow=${settings.follow} reveal=${reveal}`);
  });
  const created = widget;
  created.webContents.on('render-process-gone', (_, detail) => {
    logLife('widget-renderer-gone', detail.reason);
    if (exiting || widget!==created || created.isDestroyed()) return;
    const now=Date.now();
    if (now-crashWindowStarted>30000) { rendererCrashes=0; crashWindowStarted=now; }
    if (++rendererCrashes>=3) { reveal=false; logLife('widget-recovery-paused'); }
    created.destroy();
  });
  widget.on('closed', () => {
    logLife('widget-closed', `exiting=${exiting}`);
    widget = null;
    cursorHooked = false;
    widgetFocusable = false;
    stopCursorHook();
    if (helper) {
      try { helper.stdin.end('\n'); } catch {}
      helper = null;
    }
    if (!exiting && reveal) {
      setTimeout(() => { if (!exiting && !widget) addWidget(); }, 400);
    }
  });
}

function reconcile(forcePublish = true) {
  if (!widget || widget.isDestroyed()) return;
  const show = reveal && (!settings.follow || info.visible === true);
  let changed = false;
  if (show && !widget.isVisible()) {
    applyMouseIgnore();
    shapeWidget();
    widget.showInactive();
    raiseWidget();
    changed = true;
  }
  if (!show && widget.isVisible()) {
    abortPress();
    widget.hide();
    changed = true;
  }
  const followKey = JSON.stringify([show, info.available, info.visible, info.hostId, side, activeDock]);
  if (forcePublish || changed || followKey !== lastFollowKey) {
    lastFollowKey = followKey;
    publish();
  }
}

function syncFollower() {
  if (!widget) return;
  if (!settings.follow) {
    if (helper) {
      helper.stdin.end('\n');
      helper = null;
    }
    info = { available: false };
    abortPress();
    activeDock = '';
    widget.setAlwaysOnTop(settings.top);
    widget.setPosition(...initialPosition());
    if (settings.desktopDock) dock(settings.desktopDock, false);
    else orient();
    shapeWidget();
    reconcile();
    return;
  }
  widget.setAlwaysOnTop(false);
  applyMouseIgnore();
  if (helper) return;
  const handle = widget.getNativeWindowHandle();
  const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
  const child = spawn(path.join(__dirname, 'native/WindowFollower.exe'), [String(process.pid), String(hwnd)], { windowsHide: true });
  helper = child;
  child.stdin.on('error', () => {});
  child.stderr.resume();
  createInterface({ input: child.stdout }).on('line', line => {
    if (helper !== child) return;
    try {
      const previousHost = info.hostId;
      const previousBounds = info.bounds;
      info = JSON.parse(line);
      if (drag?.sawDown && !info.buttonDown && !drag.releaseCheck) {
        const pending = drag;
        // Yield one turn so an in-flight renderer pointerup/drag-end can win; never wait 250ms.
        pending.releaseCheck = setImmediate(() => {
          if (drag !== pending || info.buttonDown) {
            if (drag === pending) pending.releaseCheck = undefined;
            return;
          }
          finishHostPointer(pending);
        });
      }
      if (drag && info.buttonDown) drag.sawDown = true;
      if (info.visible && info.hostForeground && info.aboveHost === false) raiseWidget();
      if (
        info.visible &&
        !drag &&
        (info.hostId !== previousHost ||
          (settings.hostDock && previousBounds && (previousBounds.width !== info.bounds?.width || previousBounds.height !== info.bounds?.height)))
      ) {
        if (settings.hostDock) dock(settings.hostDock, false);
        else {
          const area = hostArea();
          const [width, height] = sizeOf();
          const [x, y] = constrain(
            area.x + (settings.hostOffsetX ?? area.width - width),
            area.y + (settings.hostOffsetY ?? area.height - height),
            width,
            height,
            area
          );
          widget.setBounds({ x, y, width, height });
          orient();
        }
      }
      reconcile(false);
      trackPointerHit();
    } catch {}
  });
  const scheduleFollowerRestart = () => {
    if (exiting || !settings.follow || !widget || widget.isDestroyed()) return;
    clearTimeout(followerRestart);
    followerRestart = setTimeout(() => {
      followerRestart = undefined;
      if (!exiting && settings.follow && !helper && widget && !widget.isDestroyed()) {
        logLife('follower-restart');
        syncFollower();
      }
    }, 500);
  };
  child.on('error', () => {
    if (helper === child) {
      helper = null;
      logLife('follower-error');
      scheduleFollowerRestart();
      reconcile(false);
    }
  });
  child.on('exit', (code, signal) => {
    if (helper === child) {
      helper = null;
      logLife('follower-exit', `code=${code} signal=${signal}`);
      scheduleFollowerRestart();
      reconcile(false);
    }
  });
  reconcile();
}

function hostArea() {
  if (!settings.follow || !info.bounds) return null;
  return screen.screenToDipRect(widget, info.bounds);
}

function constrain(x, y, width, height, area) {
  return [
    Math.round(Math.max(area.x, Math.min(area.x + area.width - width, x))),
    Math.round(Math.max(area.y, Math.min(area.y + area.height - height, y))),
  ];
}

function activeArea(bounds = widget.getBounds()) {
  return hostArea() || screen.getDisplayMatching(bounds).workArea;
}

function visualLeft(bounds, facing = side) {
  return bounds.x + (facing === 'right' ? bounds.width - settings.size : 0);
}

function orient() {
  if (!widget) return;
  const bounds = widget.getBounds();
  const area = activeArea(bounds);
  side = visualLeft(bounds) + settings.size / 2 < area.x + area.width / 2 ? 'left' : 'right';
}

function stopGlide() {
  clearInterval(glideTimer);
  glideTimer = undefined;
}

function moveTo(target, duration) {
  stopGlide();
  if (!settings.motion || !duration || !widget.isVisible()) {
    widget.setBounds(target);
    shapeWidget(target);
    return;
  }
  const start = widget.getBounds();
  const startTime = performance.now();
  glideTimer = setInterval(() => {
    const progress = Math.min(1, (performance.now() - startTime) / duration);
    const eased = 1 - (1 - progress) ** 3;
    const frame = {
      ...target,
      x: Math.round(start.x + (target.x - start.x) * eased),
      y: Math.round(start.y + (target.y - start.y) * eased),
    };
    widget.setBounds(frame);
    if (activeDock) shapeWidget(frame);
    if (progress === 1) stopGlide();
  }, 16);
}

function clearReleaseCheck(pending = drag) {
  if (!pending?.releaseCheck) return;
  clearTimeout(pending.releaseCheck);
  clearImmediate(pending.releaseCheck);
  pending.releaseCheck = undefined;
}

function logClick(stage, extra = '') {
  try {
    fs.appendFileSync(path.join(__dirname, '../test/first-click-opt.log'), `${new Date().toISOString()} ${stage} ${extra}
`);
  } catch {}
}

function finishHostPointer(pending) {
  if (drag !== pending) return;
  clearReleaseCheck(pending);
  const held = Math.round(performance.now() - pending.time);
  const click = !pending.active && held < 650;
  drag = null;
  if (click) {
    const opening = compact || bubbleClosing;
    if (opening) requestBubble(false);
    widget?.webContents.send('grok-commit-click');
    logClick('host-commit', `${held}ms opening=${opening}`);
  } else {
    widget?.webContents.send('grok-cancel-press');
    logClick('host-cancel', `${held}ms`);
  }
}

function abortPress() {
  clearReleaseCheck();
  drag = null;
  widget?.webContents.send('grok-cancel-press');
}

function dockTarget(next, area) {
  const [width, height] = sizeOf();
  const bleed = Math.round(settings.size / 20);
  return {
    x: next === 'left' ? area.x - bleed : area.x + area.width - width + bleed,
    y: area.y + area.height - height + bleed,
    width,
    height,
  };
}

function dock(next, persist = true) {
  if (!widget || !['left', 'right'].includes(next)) return;
  const before = persist ? captureUndoState() : null;
  const area = activeArea();
  if (settings.follow && !hostArea()) {
    if (persist) {
      settings.hostDock = next;
      save();
      history.record(before, captureUndoState());
    }
    return;
  }
  const target = dockTarget(next, area);
  side = activeDock = next;
  shapeWidget();
  moveTo(target, persist ? 225 : 0);
  if (persist) {
    settings[settings.follow ? 'hostDock' : 'desktopDock'] = next;
    if (!settings.follow) Object.assign(settings, { x: target.x, y: target.y });
    save();
    history.record(before, captureUndoState());
  }
  publish();
}

function shapeWidget(bounds = widget?.getBounds()) {
  if (isMac || !widget || typeof widget.setShape !== 'function') return;
  const [width, height] = sizeOf();
  const area = activeDock ? activeArea(bounds) : null;
  const xMin = area ? Math.max(0, Math.min(width - 1, area.x - bounds.x)) : 0;
  const xMax = area ? Math.max(xMin + 1, Math.min(width, area.x + area.width - bounds.x)) : width;
  const bottom = area ? Math.max(1, Math.min(height, area.y + area.height - bounds.y)) : height;
  widget.setShape([{ x: xMin, y: 0, width: xMax - xMin, height: bottom }]);
}

function resizeWidget(next) {
  if (!widget || drag) return;
  const old = widget.getBounds();
  const [width, height] = sizeOf();
  if (Math.abs(width - old.width) > 1 || Math.abs(height - old.height) > 1) {
    if (activeDock) widget.setBounds(dockTarget(activeDock, activeArea(old)));
    else {
      const [x, y] = constrain(
        side === 'right' ? old.x + old.width - width : old.x,
        old.y + old.height - height,
        width,
        height,
        activeArea(old)
      );
      widget.setBounds({ x, y, width, height });
    }
  }
  compact = next;
  publish();
}

function checkBubbleCursor() {
  if (compact || bubbleClosing || drag || !widget?.isVisible()) {
    awaySince = 0;
    return;
  }
  const { x, y, width, height } = widget.getBounds();
  const point = screen.getCursorScreenPoint();
  const inside = point.x >= x && point.x < x + width && point.y >= y && point.y < y + height;
  if (inside) {
    awaySince = 0;
    return;
  }
  const now = performance.now();
  if (!awaySince) awaySince = now;
  else if (now - awaySince >= 6100) {
    awaySince = 0;
    requestBubble(true);
  }
}

function requestBubble(next) {
  if (!next && compact) logClick('bubble-open');
  awaySince = 0;
  clearTimeout(collapseTimer);
  bubbleClosing = false;
  if (next && !compact && settings.motion) {
    bubbleClosing = true;
    publish();
    collapseTimer = setTimeout(() => {
      bubbleClosing = false;
      if (!drag) resizeWidget(true);
      publish();
    }, 180);
  } else {
    resizeWidget(next);
    publish();
  }
}

function toggleFavorite(wallId = settings.wall) {
  const list = getWallList();
  if (!list.some(item => item.id === wallId)) return false;
  const before = captureUndoState();
  const fav = new Set(settings.favorites || []);
  if (fav.has(wallId)) fav.delete(wallId);
  else fav.add(wallId);
  settings.favorites = [...fav];
  save();
  history.record(before, captureUndoState());
  publish();
  return fav.has(wallId);
}

function menu() {
  const isFav = Array.isArray(settings?.favorites) && settings.favorites.includes(settings.wall);
  return Menu.buildFromTemplate([
    { label: '打开 Grok 官方用量', click: () => { quotaWindow = createQuotaWindow(applyOfficialQuota); } },
    { label: '壁纸与挂件设置', click: () => showPanel() },
    { visible: !isMac, label: '检查 GitHub 更新', click: () => findSuiteUpdate(true) },
    { visible: !isMac, label: '自动提示套件更新', type: 'checkbox', checked: !settings.muteSuiteUpdates,
      click: item => { settings.muteSuiteUpdates = !item.checked; save(); } },
    { label: '撤销上一步 (Ctrl+Z)', enabled: history.canUndo, click: () => performUndo() },
    { label: '重做 (Ctrl+Y)', enabled: history.canRedo, click: () => performRedo() },
    { type: 'separator' },
    {
      visible: !isMac,
      label: '启用 Grok Bot 壁纸皮肤',
      type: 'checkbox',
      checked: !!settings?.skin,
      click: item => {
        const before = captureUndoState();
        settings.skin = item.checked;
        save();
        history.record(before, captureUndoState());
        skin?.tick();
        publish();
      },
    },
    {
      label: '下一张壁纸',
      click: () => {
        const before = captureUndoState();
        const nextId = nextWallpaperId(getWallList(), settings.wall);
        if (selectWallpaper(nextId)) {
          save();
          history.record(before, captureUndoState());
          skin?.tick();
          publish();
        }
      },
    },
    {
      label: '收藏当前壁纸',
      type: 'checkbox',
      checked: isFav,
      click: () => toggleFavorite(settings.wall),
    },
    { type: 'separator' },
    { visible: !isMac, label: '启动或切回 Grok Bot', click: launchHost },
    {
      visible: !isMac,
      label: '重启 Grok Bot 并接入皮肤',
      click: () => {
        restartHostWithDebug(host, runtimePort)
          .then(() => {
            skin?.start();
            publish();
          })
          .catch(err => {
            skinStatus = err.message;
            publish();
          });
      },
    },
    { type: 'separator' },
    {
      label: '显示或隐藏挂件',
      click: () => {
        addWidget();
        reveal = !reveal;
        reconcile(false);
      },
    },
    { label: '停靠左下角', click: () => dock('left') },
    { label: '停靠右下角', click: () => dock('right') },
    {
      label: '桌面悬浮（可置顶）',
      type: 'checkbox',
      checked: !settings?.follow,
      click: item => {
        const before = captureUndoState();
        settings.follow = !item.checked;
        setPass(false);
        reveal = true;
        save();
        history.record(before, captureUndoState());
        syncFollower();
      },
    },
    {
      label: '恢复挂件点击',
      click: () => {
        setPass(false);
        abortPress();
        reveal = true;
        reconcile(false);
      },
    },
    { label: '鼠标穿透', type: 'checkbox', checked: pass, click: item => setPass(item.checked) },
    { type: 'separator' },
    { label: '退出并恢复宿主皮肤', click: () => app.quit() },
  ]);
}

const PET_ASPECT = 1109 / 1419;

function pointInRect(point, rect) {
  return point.x >= rect.x && point.x < rect.x + rect.width && point.y >= rect.y && point.y < rect.y + rect.height;
}

function interactiveRects(bounds = widget.getBounds()) {
  const size = settings.size;
  const bleed = Math.round(size / 20);
  const petHeight = Math.round(size * PET_ASPECT);
  const petX = visualLeft(bounds);
  const petY = bounds.y + bounds.height - petHeight;
  const rects = [{ x: petX, y: petY, width: size, height: petHeight }];
  const toolWidth = 27;
  const toolHeight = 25 * 4 + 3 * 3;
  const toolsX = side === 'right' ? petX - 4 - toolWidth : petX + size + 4;
  const toolsBottom = bounds.y + bounds.height - size * 0.15;
  rects.push({ x: toolsX, y: toolsBottom - toolHeight, width: toolWidth, height: toolHeight });
  if (!compact && !bubbleClosing) {
    const inset = activeDock ? bleed : 0;
    rects.push({
      x: bounds.x + (side === 'left' ? bounds.width * 0.01 + inset : bounds.width * 0.01),
      y: bounds.y + bounds.height * 0.05,
      width: bounds.width * 0.98 - inset,
      height: bounds.height * 0.49,
    });
  }
  return rects;
}

function trackPointerHit() {
  try {
    if (!widget || widget.isDestroyed() || !widget.isVisible() || pass) return;
    const point = screen.getCursorScreenPoint();
    const over = !!drag || interactiveRects().some(rect => pointInRect(point, rect));
    const cursor = over ? (drag ? 'grabbing' : 'pointer') : 'default';
    if (over === hitCapture && cursor === hitCursor) return;
    hitCapture = over;
    hitCursor = cursor;
    applyMouseIgnore();
  } catch {}
}

function raiseWidget() {
  if (!widget || widget.isDestroyed() || !widget.isVisible()) return;
  try { widget.moveTop(); } catch {}
}

function hookWidgetCursor() {
  if (isMac || cursorHooked || !widget || widget.isDestroyed()) return;
  cursorHooked = true;
  try {
    widget.hookWindowMessage(0x0020, () => {
      // WM_SETCURSOR: apply the native cursor on the window thread so CSS/NOACTIVATE cannot stick on the arrow.
      if (!pass && hitCapture && (hitCursor === 'pointer' || hitCursor === 'grabbing')) setNativeCursor(hitCursor);
    });
  } catch {}
}

function applyMouseIgnore() {
  if (!widget || widget.isDestroyed()) return;
  hookWidgetCursor();
  // Never use {forward:true}: forwarded moves are unreliable on WS_EX_TRANSPARENT + NOACTIVATE
  // windows, which would leave the widget stuck click-through. Cursor tracking is done in
  // the main process with screen.getCursorScreenPoint().
  const ignore = pass || !hitCapture;
  if (ignore) widget.setIgnoreMouseEvents(true);
  else widget.setIgnoreMouseEvents(false);
  // focusable:false / WS_EX_NOACTIVATE is why CSS cursor:pointer never appears.
  // Enable focusability only while the pointer is over a real hit target (does not focus by itself).
  const wantFocusable = !ignore;
  if (wantFocusable !== widgetFocusable) {
    widgetFocusable = wantFocusable;
    try { widget.setFocusable(wantFocusable); } catch {}
  }
  if (!isMac) setNativeCursor(pass ? 'default' : hitCursor);
}

function startCursorHook() {
  if (isMac) return;
  stopCursorHook();
  if (!widget || widget.isDestroyed()) return;
  const exe = path.join(__dirname, 'native/CursorHook.exe');
  if (!fs.existsSync(exe)) return;
  const handle = widget.getNativeWindowHandle();
  const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
  const child = spawn(exe, [String(hwnd)], { windowsHide: true });
  cursorHook = child;
  child.stdin.on('error', () => {});
  child.stderr.resume();
  child.on('exit', () => { if (cursorHook === child) cursorHook = null; });
  if (!isMac) setNativeCursor(pass ? 'default' : hitCursor);
}

function stopCursorHook() {
  if (!cursorHook) return;
  try { cursorHook.stdin.write('quit\n'); cursorHook.stdin.end(); } catch {}
  cursorHook = null;
}

function setNativeCursor(name) {
  if (!cursorHook || !cursorHook.stdin.writable) return;
  const token = name === 'pointer' || name === 'hand' ? 'hand' : name === 'grabbing' || name === 'grab' ? 'grab' : 'arrow';
  try { cursorHook.stdin.write(token + '\n'); } catch {}
}

function setPass(value) {
  if (value) abortPress();
  pass = value;
  if (value) { hitCapture = false; hitCursor = 'default'; }
  applyMouseIgnore();
  publish();
}

function applyDesktop() {
  const targetId = settings.wall.startsWith('we:') ? (settings.fallbackWall || 'Character-Atlas.png') : settings.wall;
  const file = resolveWallpaperPath(targetId, assets, userWallDir);
  if (!file) return Promise.reject(new Error('找不到本地壁纸文件'));
  const command =
    "Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class GrokWallpaper { [DllImport(\"user32.dll\", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool SystemParametersInfo(int action,int param,string path,int flags); }'; if(-not [GrokWallpaper]::SystemParametersInfo(20,0,$env:GROK_WALL_FILE,3)){exit 1}";
  return promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide: true,
    env: { ...process.env, GROK_WALL_FILE: file },
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_, fileArgs) => {
    if (!settings) return;
    rendererCrashes=0;
    addWidget();
    setPass(false);
    reveal = true;
    if (settings?.follow && widget && !widget.isDestroyed()) syncFollower();
    reconcile();
    if (fileArgs.includes('--skin-only')) {
      skin?.start();
      showPanel();
    }
    if (fileArgs.includes('--suite') && !isMac) launchHost();
  });
  app.whenReady().then(async () => {
    settings = loadSettings();
    if (isMac) {
      settings.follow = false;
      settings.skin = false;
      skinStatus = 'macOS · 独立挂件与壁纸库';
      app.dock?.hide();
    }
    host = findHostExecutable(settings.hostExecutable || process.env.GROK_BOT_EXE);
    shortcutPatched = hasShortcutBackup();
    cursorTimer = setInterval(checkBubbleCursor, 120);
    hitTimer = setInterval(trackPointerHit, 20);
    if (!settings.wall.startsWith('we:') && !resolveWallpaperPath(settings.wall, assets, userWallDir)) {
      settings.wall = defaults.wall;
    }
    let lastSkinKey = '';
    skin = new Skin(
      runtimePort,
      assets,
      () => settings,
      status => {
        skinStatus = status;
        trackHostUpgrade(skin?.lastDetail);
        const nextKey = JSON.stringify([status, skin?.lastDetail]);
        if (nextKey !== lastSkinKey) {
          lastSkinKey = nextKey;
          publish();
        }
      },
      () => userWallDir
    );
    if (mode === 'skin' && !isMac) skin.start();
    if (mode === 'suite' && !isMac) launchHost();
    if (!isMac) void refreshWallpaperEngineCache().then(() => publish());
    tray = new Tray(icon);
    tray.setToolTip('Grok 壁纸与挂件');
    tray.on('click', () => showPanel());
    tray.on('right-click', () => tray.popUpContextMenu(menu()));
    tray.setContextMenu(menu());
    if (settings.officialQuota && Number.isFinite(settings.officialQuota.remaining)) {
      accountQuota = {
        remaining: settings.officialQuota.remaining,
        used: settings.officialQuota.used,
        sampledAt: settings.officialQuota.sampledAt,
        nextResetMs: settings.officialQuota.nextResetMs || null,
        planLabel: settings.officialQuota.planLabel || '',
        source: settings.officialQuota.source || '',
      };
    }
    if (!isMac) void refreshTelemetry({ includeCdp: true, forcePublish: true });
    if (!isMac) telemetryTimer = setInterval(() => {
      void refreshTelemetry({ includeCdp: Boolean(widget && (!compact || skin?.lastDetail?.connected)) });
    }, 4500);
    // Grok Bot's verified local reading avoids keeping a second Chromium account page alive.
    if (!readGrokClientQuota()) startQuotaProbe(applyOfficialQuota);
    addWidget();
    if (mode === 'skin') showPanel();
    setTimeout(findSuiteUpdate, 8000).unref();
    logLife('ready', `mode=${mode} follow=${settings.follow}`);
    globalShortcut.register('CommandOrControl+Alt+G', () => {
      addWidget();
      setPass(false);
      reveal = true;
      reconcile(false);
      if (settings.follow && !info.visible) showPanel();
    });
    globalShortcut.register('CommandOrControl+Alt+Shift+G', () => setPass(!pass));
  });
  app.on('window-all-closed', () => {});
  app.on('will-quit', () => {
    if (!installerFile) return;
    app.releaseSingleInstanceLock();
    const installer = spawn(installerFile, [], { detached: true, stdio: 'ignore' });
    installer.on('error', error => logLife('installer-launch-failed', error.code || 'error'));
    installer.unref();
  });
  app.on('before-quit', event => {
    if (exiting) return;
    event.preventDefault();
    exiting = true;
    globalShortcut.unregisterAll();
    clearInterval(cursorTimer);
    clearInterval(hitTimer);
    clearInterval(telemetryTimer);
    if (helper) helper.stdin.end('\n');
    stopCursorHook();
    try { stopQuotaProbe(); } catch {}
    logLife('before-quit');
    Promise.resolve(skin?.stop()).finally(() => app.quit());
  });
}

// Pointer hits are decided in the main process (trackPointerHit). Renderer reports are ignored
// so a missed mousemove cannot flip the widget back to WS_EX_TRANSPARENT.
ipcMain.on('grok-pointer-hit', () => {});

ipcMain.handle('grok-suite', async (event, action, data) => {
  const sender = event.sender;
  if (isMac && ['host', 'restart-host', 'desktop', 'host-select', 'shortcut-install', 'shortcut-restore'].includes(action)) {
    return { ok: false, error: '此功能需要 Windows 宿主集成' };
  }
  if (updateWindow && sender === updateWindow.webContents) {
    if (action === 'update-info') return { current: currentVersion, version: availableUpdate.version };
    if (action === 'update-choice') return handleUpdateChoice(data);
    return;
  }
  if (sender !== widget?.webContents && sender !== panel?.webContents) return;
  if (action === 'get') return snapshot();
  if (action === 'wall-preview') {
    const id = typeof data === 'string' ? data : settings.wall;
    const isWeRunning = await checkWallpaperEngineRunning();
    const media = await resolveWallpaperMedia({ ...settings, wall: id }, assets, userWallDir, isWeRunning);
    if (!media) return { kind: 'image', src: '', label: '', source: 'local' };
    return { kind: media.kind, src: media.fileUrl || media.dataUri, label: media.label, source: media.source };
  }
  if (action === 'menu') {
    menu().popup();
    return;
  }
  if (action === 'official-usage') {
    quotaWindow = createQuotaWindow(applyOfficialQuota);
    return;
  }
  if (action === 'open') {
    showPanel(data);
    return;
  }
  if (action === 'dock' && ['left', 'right'].includes(data)) {
    dock(data);
    return;
  }
  if (action === 'host') {
    launchHost();
    return;
  }
  if (action === 'restart-host') {
    try {
      await restartHostWithDebug(host, runtimePort);
      skinStatus = '正在重启 Grok Bot 并建立调试连接…';
      skin?.start();
      publish();
      return { ok: true };
    } catch (error) {
      skinStatus = error.message;
      publish();
      return { ok: false, error: error.message };
    }
  }
  if (action === 'bubble' && sender === widget?.webContents) {
    requestBubble(Boolean(data));
    return;
  }
  if (action === 'refresh-quota' && sender === widget?.webContents) {
    localUsage = readTodayUsageStats();
    recentStep = readLocalStepState();
    syncBestQuota();
    refreshQuotaProbe(applyOfficialQuota);
    void refreshTelemetry({ includeCdp: true });
    return { ok: true, state: snapshot() };
  }
  if (action === 'refresh' && sender === widget?.webContents) {
    localUsage = readTodayUsageStats();
    recentStep = readLocalStepState();
    syncBestQuota();
    refreshQuotaProbe(applyOfficialQuota);
    void refreshTelemetry({ includeCdp: true });
    skin?.start();
    publish();
    return snapshot();
  }
  if (action === 'hide-widget' && sender === widget?.webContents) {
    reveal = false;
    abortPress();
    reconcile();
    return;
  }
  if (action === 'drag-cancel' && sender === widget?.webContents) {
    abortPress();
    return;
  }
  if (action === 'drag-start' && widget && sender === widget.webContents) {
    if (Number.isFinite(data?.x) && Number.isFinite(data?.y)) {
      stopGlide();
      if (bubbleClosing) {
        clearTimeout(collapseTimer);
        bubbleClosing = false;
        publish();
      }
      // A second pointerdown mid-click must not reset the gesture; and sawDown
      // is true because the renderer already observed the press (do not wait for
      // WindowFollower, or a short click can miss both pointerup and the host fallback).
      if (drag) {
        logClick('drag-start-ignored');
        return;
      }
      drag = { point: data, active: false, time: performance.now(), sawDown: true, beforeUndo: captureUndoState() };
      logClick('drag-start');
    }
    return;
  }
  if (action === 'drag' && drag && sender === widget?.webContents) {
    if (!Number.isFinite(data?.x) || !Number.isFinite(data?.y)) return;
    const dx = data.x - drag.point.x;
    const dy = data.y - drag.point.y;
    if (!drag.active && Math.hypot(dx, dy) < 6) return;
    drag.active = true;
    if (activeDock) {
      activeDock = '';
      shapeWidget();
      publish();
    }
    const time = performance.now();
    const elapsed = Math.max(16, time - drag.time);
    drag.velocity = { x: dx / elapsed, y: dy / elapsed };
    drag.time = time;
    drag.point = data;
    const { x, y } = widget.getBounds();
    const [width, height] = sizeOf();
    const area = hostArea();
    const work = area || screen.getDisplayNearestPoint({ x: Math.round(data.x), y: Math.round(data.y) }).workArea;
    const margin = 11;
    const visual = visualLeft({ x, width }) + dx;
    const center = visual + settings.size / 2;
    const middle = work.x + work.width / 2;
    const next = center < middle - margin ? 'left' : center > middle + margin ? 'right' : side;
    const offset = next === 'right' ? width - settings.size : 0;
    const [left, top] = constrain(visual - offset, y + dy, width, height, work);
    if (left !== x || top !== y) widget.setBounds({ x: left, y: top, width, height });
    if (next !== side) {
      side = next;
      shapeWidget();
      publish();
    }
    return;
  }
  if (action === 'drag-end' && drag && sender === widget?.webContents) {
    const { active: moved, velocity, time, beforeUndo } = drag;
    clearReleaseCheck(drag);
    drag = null;
    logClick('drag-end', `moved=${moved}`);
    if (!moved) {
      // Renderer may have marked the gesture as a drag because of a coordinate
      // jump on an unfocusable owned window. If the window itself did not move,
      // treat it as a click and open immediately (no 250ms wait).
      if (compact || bubbleClosing) requestBubble(false);
      widget?.webContents.send('grok-commit-click');
      return;
    }
    const bounds = widget.getBounds();
    const area = activeArea(bounds);
    const gapBottom = Math.abs(area.y + area.height - bounds.y - bounds.height);
    const gapLeft = Math.abs(visualLeft(bounds) - area.x);
    const gapRight = Math.abs(area.x + area.width - visualLeft(bounds) - settings.size);
    if (gapBottom <= 63 && Math.min(gapLeft, gapRight) <= 74) {
      const targetDock = gapLeft < gapRight ? 'left' : 'right';
      dock(targetDock, false);
      side = activeDock = targetDock;
      settings[settings.follow ? 'hostDock' : 'desktopDock'] = targetDock;
      if (!settings.follow) {
        const dt = dockTarget(targetDock, area);
        Object.assign(settings, { x: dt.x, y: dt.y });
      }
      save();
      history.record(beforeUndo, captureUndoState());
      publish();
    } else {
      const glide = speed => Math.max(-18, Math.min(18, Math.round(speed * 34)));
      const recent = velocity && performance.now() - time < 125;
      const [x, y] = constrain(
        bounds.x + (recent ? glide(velocity.x) : 0),
        bounds.y + (recent ? glide(velocity.y) : 0),
        bounds.width,
        bounds.height,
        area
      );
      if (settings.motion && recent) moveTo({ ...bounds, x, y }, 155);
      const parked = settings.motion && recent ? { x, y } : bounds;
      if (settings.follow) Object.assign(settings, { hostDock: '', hostOffsetX: parked.x - area.x, hostOffsetY: parked.y - area.y });
      else Object.assign(settings, { desktopDock: '', x: parked.x, y: parked.y });
      save();
      history.record(beforeUndo, captureUndoState());
      publish();
    }
    return;
  }

  if (action === 'undo' && (sender === panel?.webContents || sender === widget?.webContents)) {
    return performUndo();
  }
  if (action === 'redo' && (sender === panel?.webContents || sender === widget?.webContents)) {
    return performRedo();
  }

  if (sender !== panel?.webContents) return;

  if (action === 'desktop') {
    try {
      await applyDesktop();
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }
  if (action === 'next-wall') {
    const before = captureUndoState();
    const nextId = nextWallpaperId(getWallList(), settings.wall);
    selectWallpaper(nextId);
    save();
    history.record(before, captureUndoState());
    skin?.tick();
    publish();
    return snapshot();
  }
  if (action === 'toggle-favorite') {
    toggleFavorite(typeof data === 'string' ? data : settings.wall);
    return snapshot();
  }
  if (action === 'import-wall') {
    const res = await dialog.showOpenDialog(panel, {
      title: '导入 Grok 壁纸图片',
      properties: ['openFile'],
      filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    try {
      const before = captureUndoState();
      const id = importWallpaper(res.filePaths[0], userWallDir);
      selectWallpaper(id);
      save();
      history.record(before, captureUndoState());
      skin?.tick();
      publish();
      return { ok: true, id, state: snapshot() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }
  if (action === 'remove-wall') {
    const targetId = typeof data === 'string' ? data : settings.wall;
    const before = captureUndoState();
    const removed = removeWallpaper(targetId, userWallDir);
    if (!removed) return { ok: false, error: '内置壁纸不可删除' };
    delete settings.wallPresets[targetId];
    settings.favorites = (settings.favorites || []).filter(id => id !== targetId);
    if (settings.wall === targetId) selectWallpaper(defaults.wall);
    save();
    history.record(before, captureUndoState());
    skin?.tick();
    publish();
    return { ok: true, state: snapshot() };
  }
  if (action === 'reset-wall-pos') {
    const before = captureUndoState();
    settings.positionX = 50;
    settings.positionY = 50;
    settings.zoom = 1;
    settings.edgeInset = 0;
    settings.fit = settings.wall.startsWith('we:') ? 'cover' : 'contain';
    settings.wallPresets[settings.wall] = pickPreset(settings);
    save();
    history.record(before, captureUndoState());
    skin?.tick();
    publish();
    return snapshot();
  }
  if (action === 'host-select' && sender === panel?.webContents) {
    const selection = await dialog.showOpenDialog(panel, {
      title: '选择 Grok Bot.exe', properties: ['openFile'], filters: [{ name: 'Windows EXE', extensions: ['exe'] }]
    });
    if (selection.canceled) return { ok: false, canceled: true };
    const candidate = selection.filePaths[0];
    if (!candidate || path.basename(candidate).toLowerCase() !== 'grok bot.exe') return { ok:false, error:'请选择 Grok Bot.exe' };
    settings.hostExecutable = host = candidate;
    save();
    publish();
    return { ok:true };
  }
  if (action === 'shortcut-install') {
    try {
      const res = await installShortcutLink(host);
      shortcutPatched = hasShortcutBackup();
      publish();
      return { ok: true, ...res };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }
  if (action === 'shortcut-restore') {
    try {
      const res = await restoreShortcutLink();
      shortcutPatched = hasShortcutBackup();
      publish();
      return { ok: true, ...res };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }
  if (action === 'update' && data && typeof data === 'object') {
    const beforeUndo = captureUndoState();
    const prior = { ...settings };
    for (const key of ['follow', 'top', 'motion', 'sound', 'skin', 'sidebarTransparent', 'linkWallpaperEngine', 'weOnlyWhenRunning', 'manualQuota', 'launchAtLogin']) {
      if (typeof data[key] === 'boolean') settings[key] = data[key];
    }
    if (typeof data.linkWallpaperEngine === 'boolean' && data.linkWallpaperEngine !== prior.linkWallpaperEngine) {
      if (data.linkWallpaperEngine) {
        if (!settings.wall.startsWith('we:')) settings.fallbackWall = settings.wall;
        selectWallpaper('we:auto');
      } else {
        selectWallpaper(settings.fallbackWall || 'Character-Atlas.png');
      }
    }
    if (typeof data.wall === 'string' && data.wall !== settings.wall) {
      selectWallpaper(data.wall);
    }
    if (typeof data.fallbackWall === 'string' && !data.fallbackWall.startsWith('we:')) {
      settings.fallbackWall = data.fallbackWall;
    }
    if (['contain', 'cover'].includes(data.fit)) settings.fit = data.fit;
    if (['transparent', 'dark-tint', 'glass', 'liquid'].includes(data.messageStyle)) settings.messageStyle = data.messageStyle;
    if (['transparent', 'dark-tint', 'glass', 'liquid'].includes(data.composerStyle)) settings.composerStyle = data.composerStyle;
    if (['dark', 'light'].includes(data.previewTone)) settings.previewTone = data.previewTone;
    for (const [key, min, max] of [
      ['volume', 0, 100],
      ['quotaCurrent', 0, 100],
      ['quotaWeek', 0, 100],
      ['size', 140, 300],
      ['blur', 0, 24],
      ['wallpaperBlurPx', 0, 24],
      ['wallpaperOpacity', 20, 100],
      ['opacity', 10, 95],
      ['sidebarOpacity', 0, 95],
      ['scrim', 0, 75],
      ['positionX', 0, 100],
      ['positionY', 0, 100],
      ['edgeInset', 0, 60],
    ]) {
      if (Number.isFinite(data[key])) settings[key] = Math.max(min, Math.min(max, Math.round(data[key])));
    }
    if (Number.isFinite(data.sidebarOpacity) && data.sidebarOpacity > 0 && data.sidebarTransparent === undefined) {
      settings.sidebarTransparent = false;
    }
    if (Number.isFinite(data.zoom)) {
      settings.zoom = Math.max(0.6, Math.min(2.2, Math.round(data.zoom * 100) / 100));
    }
    settings.wallPresets[settings.wall] = pickPreset(settings);
    if (prior.launchAtLogin !== settings.launchAtLogin) {
      app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin, path: process.execPath, args: [app.getAppPath(), '--autostart'] });
    }
    save();
    const mergeKey = data.__tx === 'drag'
      ? ''
      : Object.keys(data).filter(k => k !== '__tx').sort().join(',') === 'zoom'
        ? 'update:zoom'
        : Object.keys(data).filter(k => !k.startsWith('__')).every(k => ['volume', 'quotaCurrent', 'quotaWeek', 'size', 'blur', 'wallpaperBlurPx', 'wallpaperOpacity', 'opacity', 'sidebarOpacity', 'scrim', 'positionX', 'positionY', 'edgeInset'].includes(k))
          ? 'update:' + Object.keys(data).filter(k => !k.startsWith('__')).sort().join(',')
          : '';
    history.record(beforeUndo, captureUndoState(), mergeKey);
    if (prior.follow !== settings.follow || (prior.top !== settings.top && !settings.follow)) syncFollower();
    if (prior.size !== settings.size) resizeWidget(compact);
    skin?.tick();
    publish();
    return snapshot();
  }
});
