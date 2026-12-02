const { BrowserWindow } = require('electron');

const USAGE_URL = 'https://grok.com/dashboard';
const HEADING = /^(?:weekly\s+(?:supergrok\s+)?(?:usage\s+)?(?:limit|pool)|(?:supergrok\s+)?weekly(?:\s+usage)?(?:\s+limit)?|usage\s+pool|每周(?:超级)?(?:用量|额度|使用)(?:上限|池)?|每周用量上限|每周用量|每周额度|用量池)\s*[:：]?\s*(.*)$/i;
const PERCENT = /(?:(used|remaining|已用|剩余)\s*[:：]?\s*)?(\d{1,3}(?:\.\d+)?)\s*%\s*(used|remaining|已用|剩余)?/i;
const WEEKLY_CONTEXT = /weekly[^.!?。！？]*?(?:usage|limit|pool|quota)|(?:usage|limit|pool|quota)[^.!?。！？]*?weekly|每周[^。！？]*(?:用量|额度|上限)/i;

function official(url) {
  try {
    const host = new URL(url).hostname;
    return new URL(url).protocol === 'https:' && (host === 'grok.com' || host === 'www.grok.com');
  } catch {
    return false;
  }
}

function toRemaining(percentage, direction) {
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) return null;
  if (/^(remaining|剩余)$/i.test(direction)) return Math.round(percentage * 10) / 10;
  if (/^(used|已用)$/i.test(direction)) return Math.round((100 - percentage) * 10) / 10;
  return null;
}

function result(remaining, used, source = 'web-dashboard') {
  return { remaining, used, sampledAt: Date.now(), source };
}

function parseWeekly(text) {
  if (!text) return null;
  const lines = String(text).replace(/\r/g, '\n').replace(/\u00a0/g, ' ').split('\n').map(line => line.trim()).filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i].match(HEADING);
    if (!heading) continue;
    for (const candidate of [heading[1], ...lines.slice(i + 1, i + 6)]) {
      if (!candidate) continue;
      if (!/^[\s]*(?:(?:used|remaining|已用|剩余)\s*[:：]?\s*)?\d{1,3}(?:\.\d+)?\s*%/i.test(candidate)) continue;
      const match = String(candidate).match(PERCENT);
      if (!match) continue;
      if (!match[1] && !match[3] && !/^\d{1,3}(?:\.\d+)?\s*%$/.test(candidate.trim())) continue;
      const direction = match[1] || match[3] || 'used';
      const remaining = toRemaining(Number(match[2]), direction);
      if (remaining == null) continue;
      return result(remaining, Math.round((100 - remaining) * 10) / 10);
    }
  }

  for (const line of lines) {
    if (!WEEKLY_CONTEXT.test(line)) continue;
    const match = line.match(PERCENT);
    const direction = match?.[1] || match?.[3];
    if (!direction) continue;
    const remaining = toRemaining(Number(match[2]), direction);
    if (remaining != null) return result(remaining, Math.round((100 - remaining) * 10) / 10);
  }
  return null;
}

function looksSignedIn(text, url) {
  if (!official(url)) return false;
  if (/accounts\.x\.ai|sign[_-]?in|\/login/i.test(url)) return false;
  const body = String(text || '');
  if (parseWeekly(body)) return true;
  if (/(^|\n)\s*(sign in|log in|登录账号|登录以继续)\b/i.test(body) && !/sign out|log out|退出登录|登出/i.test(body)) return false;
  if (/请先登录|sign in to continue|log in to continue/i.test(body)) return false;
  return /sign out|log out|退出登录|登出|(^|\n)\s*(usage|settings|用量|设置)\b/i.test(body);
}

function usageTabScript() {
  return `(() => {
    const labels = ['Usage', '用量', '使用情况'];
    const nodes = [...document.querySelectorAll('a,button,[role="tab"],[role="link"]')];
    const target = nodes.find(el => {
      const label = (el.textContent || '').trim();
      const href = String(el.getAttribute('href') || el.href || '');
      return labels.some(item => label === item || label.startsWith(item + ' ')) || /\\/usage\\b|tab=usage|dashboard\\/usage/i.test(href);
    });
    if (target) { target.click(); return (target.textContent || '').trim(); }
    return '';
  })()`;
}

function attachSampler(win, onUpdate) {
  let reading = false;
  let tabClicks = 0;
  async function sample() {
    if (reading || win.isDestroyed()) return;
    const url = win.webContents.getURL();
    if (!official(url) || win.webContents.isLoadingMainFrame()) return;
    reading = true;
    try {
      const text = await win.webContents.executeJavaScript('document.body?.innerText || ""');
      if (win.isDestroyed() || win.webContents.getURL() !== url || win.webContents.isLoadingMainFrame()) return;
      const quota = parseWeekly(text);
      if (!quota && tabClicks < 4) {
        try {
          const clicked = await win.webContents.executeJavaScript(usageTabScript());
          if (clicked) {
            tabClicks += 1;
            return;
          }
        } catch {}
      }

      if (quota) onUpdate(quota, { status: 'ok', message: '' });
      else if (looksSignedIn(text, win.webContents.getURL())) {
        onUpdate(null, { status: 'need-usage', message: '已登录，但还没读到 Usage 百分比。请在用量窗口打开 Usage 页。' });
      } else {
        onUpdate(null, { status: 'login', message: '请在插件内的官方用量窗口登录（系统浏览器或 Grok Bot 的登录不会同步）。' });
      }
    } catch {
    } finally {
      reading = false;
    }
  }
  const tick = setInterval(sample, 4000);
  const timers = [800, 2000, 4500, 8000].map(ms => setTimeout(sample, ms));
  const stop = () => {
    clearInterval(tick);
    for (const timer of timers) clearTimeout(timer);
  };
  win.on('closed', stop);
  for (const eventName of ['did-finish-load', 'did-navigate', 'did-navigate-in-page', 'did-stop-loading']) {
    win.webContents.on(eventName, () => {
      if (eventName === 'did-navigate') tabClicks = 0;
      setTimeout(sample, 400);
    });
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const host = new URL(url).hostname;
      if (host === 'grok.com' || host === 'www.grok.com' || host.endsWith('.x.ai') || host === 'x.com' || host === 'www.x.com' || host.endsWith('.x.com')) {
        win.loadURL(url).catch(() => {});
      }
    } catch {}
    return { action: 'deny' };
  });
  win.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) {
      onUpdate(null, { status: 'unavailable', message: '官网用量页面暂时无法加载，请再试一次。' });
    }
  });
  win.loadURL(USAGE_URL).catch(() => {});
  return { stop };
}

let lastReload = 0;
let refreshTimer;
let refreshDeadline = 0;
function createQuotaSession(onUpdate, options = {}) {
  const show = options.show !== false;
  const win = new BrowserWindow({
    title: 'Grok 官方账户用量',
    width: 1040,
    height: 760,
    show,
    autoHideMenuBar: true,
    skipTaskbar: !show,
    webPreferences: {
      partition: 'persist:grok-official-usage',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  attachSampler(win, onUpdate);
  return win;
}

let sessionWindow;

function startQuotaProbe(onUpdate) {
  if (sessionWindow && !sessionWindow.isDestroyed()) return sessionWindow;
  sessionWindow = createQuotaSession(onUpdate, { show: false });
  sessionWindow.on('closed', () => {
    if (sessionWindow && sessionWindow.isDestroyed()) sessionWindow = null;
  });
  return sessionWindow;
}

function createQuotaWindow(onUpdate) {
  if (sessionWindow && !sessionWindow.isDestroyed()) {
    sessionWindow.show();
    sessionWindow.focus();
    return sessionWindow;
  }
  sessionWindow = createQuotaSession(onUpdate, { show: true });
  sessionWindow.on('closed', () => {
    if (sessionWindow && sessionWindow.isDestroyed()) sessionWindow = null;
  });
  return sessionWindow;
}

function refreshQuotaProbe(onUpdate) {
  const win = startQuotaProbe(onUpdate);
  onUpdate(null, { status: 'refreshing', message: '正在刷新额度…' });
  refreshDeadline = Date.now() + 15000;
  if (refreshTimer) return;
  const refresh = () => {
    refreshTimer = null;
    if (win.isDestroyed()) return;
    const contents = win.webContents;
    if (contents.isLoadingMainFrame()) {
      if (Date.now() >= refreshDeadline) {
        const current = contents.getURL();
        const pending = contents.navigationHistory.getActiveEntry()?.url || current;
        if (!win.isVisible() && (!current || current === 'about:blank' || official(current)) &&
            (!pending || pending === 'about:blank' || official(pending))) {
          lastReload = Date.now();
          win.loadURL(USAGE_URL).catch(() => {});
        } else {
          onUpdate(null, { status: 'unavailable', message: '官网用量页面加载超时，请再试一次。' });
        }
        return;
      }
      refreshTimer = setTimeout(refresh, 500);
      return;
    }
    const url = contents.getURL();
    if (official(url)) {
      lastReload = Date.now();
      contents.reloadIgnoringCache();
    } else if (!url || url === 'about:blank' || url.startsWith('chrome-error:')) {
      lastReload = Date.now();
      win.loadURL(USAGE_URL).catch(() => {});
    } else {
      onUpdate(null, { status: 'login', message: '请在插件内的官方用量窗口完成登录，再刷新额度。' });
    }
  };
  const delay = Math.max(0, 4000 - (Date.now() - lastReload));
  if (delay) refreshTimer = setTimeout(refresh, delay);
  else refresh();
}

function stopQuotaProbe() {
  clearTimeout(refreshTimer);
  refreshTimer = null;
  if (sessionWindow && !sessionWindow.isDestroyed()) sessionWindow.close();
  sessionWindow = null;
}

module.exports = { createQuotaWindow, startQuotaProbe, stopQuotaProbe, refreshQuotaProbe, parseWeekly };

