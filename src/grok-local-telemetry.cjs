const fs = require('node:fs');
const path = require('node:path');

const fileJsonCache = new Map();

function getDefaultGrokPersistenceDir() {
  if (process.env.GROK_BOT_PERSIST_DIR) return process.env.GROK_BOT_PERSIST_DIR;
  const appData = process.env.APPDATA || '';
  return appData ? path.join(appData, 'Grok Bot', 'sand-client-persistence') : '';
}

function decodeBase32Key(name) {
  const clean = String(name || '').replace(/\.blob$/i, '').toLowerCase();
  if (!clean) return '';
  const alpha = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0;
  let val = 0;
  const out = [];
  for (const ch of clean) {
    const idx = alpha.indexOf(ch);
    if (idx < 0) return '';
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((val >> bits) & 0xff);
    }
  }
  return Buffer.from(out).toString('utf8');
}

function readJsonCached(filePath, stat) {
  const key = `${filePath}|${stat.mtimeMs}|${stat.size}`;
  if (fileJsonCache.has(key)) return fileJsonCache.get(key);
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    parsed = null;
  }
  if (fileJsonCache.size > 96) fileJsonCache.clear();
  fileJsonCache.set(key, parsed);
  return parsed;
}

function indexPersistenceDir(persistDir) {
  if (!persistDir || !fs.existsSync(persistDir)) return [];
  const rows = [];
  let entries;
  try {
    entries = fs.readdirSync(persistDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.blob')) continue;
    const key = decodeBase32Key(entry.name);
    if (!key) continue;
    const filePath = path.join(persistDir, entry.name);
    try {
      const stat = fs.statSync(filePath);
      rows.push({ key, filePath, stat });
    } catch {}
  }
  return rows;
}

function getActiveAccountPrefix(rows) {
  const slot = rows.find(r => r.key === 'sand.client.slice.client-meta.account-slot');
  if (!slot) return '';
  const data = readJsonCached(slot.filePath, slot.stat);
  const rawAccount = typeof data?.value === 'string' ? data.value.trim() : '';
  if (!rawAccount) return '';
  return `sand.client.slice.account.${encodeURIComponent(rawAccount)}.`;
}

function findAccountSlice(rows, suffix, accountPrefix) {
  const exact = accountPrefix
    ? rows.find(r => r.key === `${accountPrefix}${suffix}`)
    : null;
  if (exact) return exact;
  const candidates = rows
    .filter(r => r.key.startsWith('sand.client.slice.account.') && r.key.endsWith(`.${suffix}`))
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  return candidates[0] || null;
}

function readGrokClientQuota(persistDir = getDefaultGrokPersistenceDir()) {
  const rows = indexPersistenceDir(persistDir);
  if (!rows.length) return null;
  const prefix = getActiveAccountPrefix(rows);
  const row = findAccountSlice(rows, 'weekly-usage.cache', prefix);
  if (!row) return null;
  const json = readJsonCached(row.filePath, row.stat);
  const reading = json?.value?.reading;
  const usage = reading?.usage;
  const pct = Number(usage?.percentUsed);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
  const used = Math.round(pct * 10) / 10;
  const remaining = Math.round(Math.max(0, Math.min(100, 100 - pct)) * 10) / 10;
  return {
    remaining,
    used,
    sampledAt: Number(reading?.readAtMs) || Math.round(row.stat.mtimeMs),
    nextResetMs: Number(usage?.nextResetMs) || null,
    planLabel: String(usage?.unifiedPlanName || usage?.grokPlanLabel || '').trim(),
    source: 'grok-client',
  };
}

function estimateTokens(text) {
  if (!text) return 0;
  const s = String(text);
  let cjk = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af)) cjk++;
  }
  return Math.round(cjk * 1.45 + (s.length - cjk) / 3.6);
}

function readTodayUsageStats(persistDir = getDefaultGrokPersistenceDir(), nowMs = Date.now()) {
  const rows = indexPersistenceDir(persistDir);
  if (!rows.length) return null;
  const prefix = getActiveAccountPrefix(rows);
  const start = new Date(nowMs);
  start.setHours(0, 0, 0, 0);
  const startOfDayMs = start.getTime();

  const transcriptRows = rows.filter(r => {
    if (!r.key.startsWith(prefix || 'sand.client.slice.account.')) return false;
    return r.key.includes('.transcript.replicas.') && r.stat.mtimeMs >= startOfDayMs;
  });

  let userMessages = 0;
  let assistantMessages = 0;
  let activeSessions = 0;
  let charCount = 0;
  let estimatedTokens = 0;
  let lastMessageAt = 0;

  for (const row of transcriptRows) {
    const json = readJsonCached(row.filePath, row.stat);
    const entries = json?.value?.entries;
    if (!Array.isArray(entries)) continue;
    let sessionHit = false;
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const ts = Number(entry.timestampMs);
      if (!Number.isFinite(ts) || ts < startOfDayMs || ts > nowMs + 60000) continue;

      if (entry.kind === 'message' && entry.role === 'user') {
        const text = String(entry.content || '');
        userMessages += 1;
        charCount += text.length;
        estimatedTokens += estimateTokens(text);
        sessionHit = true;
        if (ts > lastMessageAt) lastMessageAt = ts;
      } else if (
        (entry.kind === 'send-message' && ['text', 'cursor-agent'].includes(entry.message?.type)) ||
        (entry.kind === 'message' && entry.role === 'assistant')
      ) {
        const text = String(entry.message?.content || entry.content || '');
        assistantMessages += 1;
        charCount += text.length;
        estimatedTokens += estimateTokens(text);
        sessionHit = true;
        if (ts > lastMessageAt) lastMessageAt = ts;
      }
    }
    if (sessionHit) activeSessions += 1;
  }

  return {
    totalMessages: userMessages + assistantMessages,
    userMessages,
    assistantMessages,
    activeSessions,
    charCount,
    estimatedTokens,
    lastMessageAt,
    sampledAt: nowMs,
  };
}

function cleanPreviewText(raw, maxLen = 42) {
  const compact = String(raw || '')
    .replace(/[`*_>#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!compact) return '';
  return compact.length > maxLen ? `${compact.slice(0, maxLen - 1)}…` : compact;
}

function readLocalStepState(persistDir = getDefaultGrokPersistenceDir()) {
  const rows = indexPersistenceDir(persistDir);
  if (!rows.length) return null;
  const prefix = getActiveAccountPrefix(rows);

  const selRow = findAccountSlice(rows, 'selection.last-agent', prefix);
  const selectedAgentId = selRow ? readJsonCached(selRow.filePath, selRow.stat)?.value?.agentId || '' : '';

  const rosterRow = findAccountSlice(rows, 'roster.last-roster', prefix);
  const rosterEntries = rosterRow ? readJsonCached(rosterRow.filePath, rosterRow.stat)?.value?.rows : null;
  const cloudRow = findAccountSlice(rows, 'cloud-agents.infos', prefix);
  const cloudEntries = cloudRow ? readJsonCached(cloudRow.filePath, cloudRow.stat)?.value?.entries : null;

  let activeRow = null;
  if (Array.isArray(rosterEntries) && rosterEntries.length) {
    const visibleRows = rosterEntries.filter(r => r && !r.isRemovedFromSidebar);
    const pool = visibleRows.length ? visibleRows : rosterEntries;
    const awaiting = pool.filter(r => r?.awaitingUserResponse).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (awaiting.length) activeRow = awaiting[0];
    if (!activeRow) {
      activeRow = [...pool].sort((a, b) => (b.updatedAt || b.lastActivityAt || 0) - (a.updatedAt || a.lastActivityAt || 0))[0] || null;
    }
    const selectedRow = selectedAgentId ? pool.find(r => r?.id === selectedAgentId) : null;
    if (selectedRow && activeRow && (selectedRow.updatedAt || 0) >= (activeRow.updatedAt || 0) - 5 * 60 * 1000) {
      activeRow = selectedRow;
    }
  }

  let runningCloud = null;
  if (Array.isArray(cloudEntries) && cloudEntries.length) {
    runningCloud = cloudEntries.find(e => e?.info?.status === 'running') || null;
  }

  if (runningCloud) {
    const taskName = cleanPreviewText(runningCloud.info?.name || '云端任务', 34);
    return {
      statusKind: 'working',
      headline: '云端运行中',
      agentName: 'Cloud Agent',
      detail: taskName,
      updatedAt: Number(runningCloud.info?.updatedAtMs) || Date.now(),
      source: 'grok-local',
    };
  }

  if (activeRow) {
    const agentName = String(activeRow.name || '').trim() || 'Grok';
    const preview = cleanPreviewText(
      activeRow.lastEntry?.sessionPreview?.text || activeRow.lastEntry?.text || '',
      38
    );
    const awaiting = Boolean(activeRow.awaitingUserResponse);
    return {
      statusKind: awaiting ? 'awaiting' : 'done',
      headline: awaiting ? '待你回复' : '最近完成',
      agentName,
      detail: preview || '暂无步骤摘要',
      updatedAt: Number(activeRow.updatedAt || activeRow.lastActivityAt) || 0,
      source: 'grok-local',
    };
  }

  return null;
}

async function probeLiveHostStep(port = 9239, timeoutMs = 950) {
  if (!port) return null;
  let targets;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    targets = await res.json();
  } catch {
    return null;
  }
  const page = Array.isArray(targets)
    ? targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl && !String(t.url || '').startsWith('devtools://'))
    : null;
  if (!page) return null;

  const WebSocketImpl = globalThis.WebSocket;
  if (!WebSocketImpl) return null;

  return new Promise(resolve => {
    let settled = false;
    let ws;
    const finish = val => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws?.close(); } catch {}
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs + 300);

    try {
      ws = new WebSocketImpl(page.webSocketDebuggerUrl);
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: {
            returnByValue: true,
            expression: `(() => {
              const workingEls = [...document.querySelectorAll('[role="status"], .sand-agent-status, .sand-chat-status, [data-testid*="status"], main span, main div')]
                .map(e => (e.childElementCount === 0 ? (e.textContent || '').trim() : ''))
                .filter(t => t && t.length <= 80 && /(正在工作|正在思考|正在处理|working|generating|streaming|running|building)/i.test(t));
              const stopBtn = document.querySelector('button[aria-label*="Stop" i], button[aria-label*="停止"], button[data-testid*="stop"]');
              const activeText = workingEls[workingEls.length - 1] || '';
              const agentTitle = (document.querySelector('header h1, header [data-testid*="title"], .sand-agents-sidebar [aria-current="page"], .sand-agent-item[aria-selected="true"]')?.textContent || '').trim().split('\\n')[0] || '';
              const busy = Boolean(stopBtn || workingEls.length > 0);
              return { busy, activeText, agentTitle };
            })()`
          }
        }));
      });
      ws.addEventListener('message', ev => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.id !== 1) return;
          const v = msg?.result?.result?.value;
          if (!v || !v.busy) return finish(null);
          const cleanActive = cleanPreviewText(v.activeText, 36);
          const cleanAgent = cleanPreviewText(v.agentTitle, 22);
          finish({
            statusKind: 'working',
            headline: '进行中',
            agentName: cleanAgent || 'Grok Bot',
            detail: cleanActive || '正在处理当前任务',
            updatedAt: Date.now(),
            source: 'grok-cdp',
          });
        } catch {
          finish(null);
        }
      });
      ws.addEventListener('error', () => finish(null));
      ws.addEventListener('close', () => finish(null));
    } catch {
      finish(null);
    }
  });
}

function mergeQuotaReadings(webQuota, localQuota) {
  const hasWeb = Boolean(webQuota && Number.isFinite(webQuota.remaining));
  const hasLocal = Boolean(localQuota && Number.isFinite(localQuota.remaining));
  if (!hasWeb && !hasLocal) return null;
  if (!hasWeb) return localQuota;
  if (!hasLocal) return { ...webQuota, source: webQuota.source || 'web-dashboard' };
  const webTs = Number(webQuota.sampledAt) || 0;
  const localTs = Number(localQuota.sampledAt) || 0;
  // Prefer Grok Bot's native 0.1% reading whenever it is fresher or within 90s of the web scrape
  if (localTs >= webTs - 90000) {
    return {
      ...localQuota,
      nextResetMs: localQuota.nextResetMs || webQuota.nextResetMs || null,
    };
  }
  return {
    ...webQuota,
    nextResetMs: webQuota.nextResetMs || localQuota.nextResetMs || null,
    planLabel: webQuota.planLabel || localQuota.planLabel || '',
    source: webQuota.source || 'web-dashboard',
  };
}

module.exports = {
  cleanPreviewText,
  decodeBase32Key,
  estimateTokens,
  getDefaultGrokPersistenceDir,
  mergeQuotaReadings,
  probeLiveHostStep,
  readGrokClientQuota,
  readLocalStepState,
  readTodayUsageStats,
};
