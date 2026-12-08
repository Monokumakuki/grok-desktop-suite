const api = window.grokSuite;
const by = id => document.getElementById(id);
const keys = [
  'weOnlyWhenRunning',
  'fallbackWall',
  'fit',
  'skin',
  'sidebarTransparent',
  'positionX',
  'positionY',
  'zoom',
  'edgeInset',
  'wallpaperBlurPx',
  'wallpaperOpacity',
  'scrim',
  'blur',
  'opacity',
  'sidebarOpacity',
  'follow',
  'top',
  'motion',
  'sound',
  'size',
  'volume',
  'manualQuota',
  'quotaCurrent',
  'quotaWeek',
  'launchAtLogin',
];

let latestState = null;
const wallPreviewCache = new Map();
const mediaDimCache = new Map();
let previewWallRequested = '';
let lastDrawGeom = { cw: 420, ch: 308, drawW: 420, drawH: 308 };

// Tab switching
for (const btn of document.querySelectorAll('.tab')) {
  btn.onclick = () => {
    for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b === btn);
    const target = btn.dataset.tab;
    by('tab-skin').hidden = target !== 'skin';
    by('tab-widget').hidden = target !== 'widget';
    const pv = document.querySelector('.preview-video');
    if (pv && pv.src) {
      if (target === 'skin' && !document.hidden) pv.play?.().catch(() => {});
      else pv.pause?.();
    }
  };
}
document.addEventListener('visibilitychange', () => {
  const pv = document.querySelector('.preview-video');
  if (!pv || !pv.src) return;
  if (document.hidden || by('tab-skin').hidden) pv.pause?.();
  else pv.play?.().catch(() => {});
});

async function ensurePreviewMedia(wallId, cacheKey) {
  if (!wallId) return null;
  if (wallPreviewCache.has(cacheKey)) return wallPreviewCache.get(cacheKey);
  if (previewWallRequested === cacheKey) return null;
  previewWallRequested = cacheKey;
  try {
    const res = await api.call('wall-preview', wallId);
    if (res && res.src) {
      wallPreviewCache.set(cacheKey, res);
      if (res.kind !== 'video') {
        const probe = new Image();
        probe.onload = () => {
          mediaDimCache.set(cacheKey, { w: probe.naturalWidth, h: probe.naturalHeight });
          if (latestState?.settings?.wall === wallId) preview(latestState);
        };
        probe.src = res.src;
      }
    }
    if (latestState?.settings?.wall === wallId) preview(latestState);
    return res || null;
  } finally {
    if (previewWallRequested === cacheKey) previewWallRequested = '';
  }
}

function previewCardStyle(el, modeName, cardRgb, cardAlpha, blurPx, dark) {
  if (modeName === 'transparent') {
    el.style.background = 'transparent';
    el.style.backdropFilter = 'none';
    el.style.border = '1px dashed rgba(255,255,255,0.16)';
    el.style.boxShadow = 'none';
  } else if (modeName === 'dark-tint') {
    el.style.background = dark ? `rgba(16, 14, 22, ${cardAlpha})` : `rgba(252, 247, 238, ${Math.min(0.86, cardAlpha + 0.14)})`;
    el.style.backdropFilter = 'none';
    el.style.border = dark ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(120,92,58,0.18)';
    el.style.boxShadow = '0 2px 10px rgba(0,0,0,0.22)';
  } else if (modeName === 'liquid') {
    const top = dark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.58)';
    const bot = dark ? `rgba(22,16,30,${Math.max(0.24, cardAlpha * 0.68)})` : `rgba(244,234,218,${Math.max(0.32, cardAlpha * 0.72)})`;
    el.style.background = `linear-gradient(165deg, ${top}, ${bot})`;
    el.style.backdropFilter = `blur(${blurPx}px) saturate(135%)`;
    el.style.border = dark ? '1px solid rgba(255,255,255,0.24)' : '1px solid rgba(180,142,86,0.34)';
    el.style.boxShadow = 'inset 0 1px 0 rgba(255,255,255,0.28), inset 0 -1px 0 rgba(0,0,0,0.22), 0 8px 24px rgba(8,6,14,0.34)';
  } else {
    el.style.background = `rgb(${cardRgb} / ${cardAlpha})`;
    el.style.backdropFilter = blurPx ? `blur(${blurPx}px) saturate(118%)` : 'none';
    el.style.border = '1px solid rgba(222,184,118,0.28)';
    el.style.boxShadow = '0 4px 16px rgba(10,6,14,0.22)';
  }
}

function preview(state) {
  const s = state.settings;
  const target = by('preview');
  const stage = by('preview-stage');
  const dark = s.previewTone !== 'light';
  target.classList.toggle('light', !dark);

  const hostW = state.hostRect?.width || 1040;
  const hostH = state.hostRect?.height || 762;
  stage.style.aspectRatio = `${hostW} / ${hostH}`;

  const frame = stage.querySelector('.preview-frame');
  const stageRect = stage.getBoundingClientRect();
  const stageScale = stageRect.height > 40 ? stageRect.height / hostH : 310 / hostH;
  const insetPx = Math.round((s.edgeInset ?? 0) * stageScale);
  frame.style.inset = `${insetPx}px`;
  frame.style.borderRadius = insetPx > 0 ? '10px' : '0';

  const img = stage.querySelector('.preview-img');
  const video = stage.querySelector('.preview-video');
  const scrim = stage.querySelector('.preview-scrim');
  const sidebar = stage.querySelector('.preview-sidebar');
  const msg = stage.querySelector('.preview-msg');
  const empty = stage.querySelector('.preview-empty');
  const glass = stage.querySelector('.glass');

  const cacheKey = s.wall === 'we:auto' ? `${s.wall}|${s.weOnlyWhenRunning}|${state.weStatus?.activeTitle || ''}|${state.weStatus?.running}` : s.wall;
  const cached = wallPreviewCache.get(cacheKey);
  if (!cached) ensurePreviewMedia(s.wall, cacheKey);

  const filterCss = s.wallpaperBlurPx ? `blur(${s.wallpaperBlurPx}px)` : 'none';
  const opacityVal = String((s.wallpaperOpacity ?? 100) / 100);
  const fitMode = s.fit === 'cover' ? 'cover' : 'contain';
  const zoom = Number(s.zoom ?? 1);
  const posX = Number(s.positionX ?? 50);
  const posY = Number(s.positionY ?? 50);

  const frameRect = frame.getBoundingClientRect();
  const cw = Math.max(120, frameRect.width || stageRect.width || 420);
  const ch = Math.max(90, frameRect.height || stageRect.height || 310);

  let dims = mediaDimCache.get(cacheKey);
  if (cached?.kind === 'video' && video.videoWidth && video.videoHeight) {
    dims = { w: video.videoWidth, h: video.videoHeight };
    mediaDimCache.set(cacheKey, dims);
  }

  let drawW = cw * zoom;
  let drawH = ch * zoom;
  let left = Math.round((cw - drawW) * (posX / 100));
  let top = Math.round((ch - drawH) * (posY / 100));
  if (dims && dims.w && dims.h) {
    const baseScale = fitMode === 'cover' ? Math.max(cw / dims.w, ch / dims.h) : Math.min(cw / dims.w, ch / dims.h);
    drawW = Math.round(dims.w * baseScale * zoom);
    drawH = Math.round(dims.h * baseScale * zoom);
    left = Math.round((cw - drawW) * (posX / 100));
    top = Math.round((ch - drawH) * (posY / 100));
  }
  lastDrawGeom = { cw, ch, drawW, drawH };

  if (cached?.kind === 'video' && cached?.src) {
    img.style.display = 'none';
    video.hidden = false;
    video.preload = 'auto';
    video.disablePictureInPicture = true;
    if (video.getAttribute('src') !== cached.src && video.src !== cached.src) {
      video.onloadedmetadata = () => preview(latestState);
      video.src = cached.src;
    }
    video.style.width = `${drawW}px`;
    video.style.height = `${drawH}px`;
    video.style.left = `${left}px`;
    video.style.top = `${top}px`;
    video.style.opacity = opacityVal;
    video.style.filter = filterCss;
    if (!document.hidden && !by('tab-skin').hidden && video.paused) {
      video.play?.().catch(() => {});
    }
  } else {
    video.hidden = true;
    if (video.src) {
      video.pause?.();
      video.removeAttribute('src');
    }
    img.style.display = 'block';
    img.style.backgroundImage = cached?.src ? `url("${cached.src}")` : 'none';
    if (dims) {
      img.style.backgroundSize = `${drawW}px ${drawH}px`;
      img.style.backgroundPosition = `${left}px ${top}px`;
    } else {
      img.style.backgroundSize = fitMode;
      img.style.backgroundPosition = `${posX}% ${posY}%`;
    }
    img.style.opacity = opacityVal;
    img.style.filter = filterCss;
  }

  const wallToneLight = s.wall === 'Character-Atlas.png' || s.wall === 'Character-Atlas-Side.png';
  stage.style.backgroundColor = wallToneLight ? '#f5eedc' : '#1b1121';

  const wash = dark ? '24 16 30' : '250 243 227';
  const card = dark ? '32 22 40' : '255 249 238';
  const ink = dark ? '#f6ece8' : '#2a1f24';
  scrim.style.backgroundColor = `rgb(${wash} / ${(s.scrim ?? 26) / 100})`;

  const blurPx = s.blur ?? 14;
  const sideTransparent = Boolean(s.sidebarTransparent) || Number(s.sidebarOpacity ?? 0) === 0;
  const sideAlpha = sideTransparent ? 0 : (s.sidebarOpacity ?? 0) / 100;
  const cardAlpha = (s.opacity ?? 58) / 100;

  sidebar.textContent = sideTransparent ? '侧栏透明' : '侧栏磨砂';
  sidebar.style.backgroundColor = sideTransparent ? 'transparent' : `rgb(${wash} / ${sideAlpha})`;
  sidebar.style.backdropFilter = sideTransparent || !blurPx ? 'none' : `blur(${blurPx}px)`;
  sidebar.style.borderColor = sideTransparent ? 'transparent' : 'rgba(222,184,118,.28)';
  sidebar.style.color = ink;

  previewCardStyle(msg, s.messageStyle || 'dark-tint', card, cardAlpha, blurPx, dark);
  msg.style.color = ink;
  empty.style.color = ink;

  previewCardStyle(glass, s.composerStyle || 'liquid', card, cardAlpha, blurPx, dark);
  glass.style.color = ink;
}

function makeWallCard(item, selectedId) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'wall-card' + (item.id === selectedId ? ' selected' : '');
  card.title = item.label;

  const img = document.createElement('img');
  img.className = 'wall-thumb';
  img.alt = item.label;
  img.loading = 'lazy';
  if (item.thumbUrl) img.src = item.thumbUrl;

  const meta = document.createElement('div');
  meta.className = 'wall-meta';
  meta.textContent = item.label;

  card.append(img, meta);
  if (item.tag || item.id === 'we:auto') {
    const badge = document.createElement('span');
    badge.className = 'wall-badge';
    badge.textContent = item.id === 'we:auto' ? '跟随 WE' : item.tag;
    card.append(badge);
  } else if (!item.builtin) {
    const badge = document.createElement('span');
    badge.className = 'wall-badge';
    badge.textContent = '导入';
    card.append(badge);
  }
  if (item.favorite) {
    const fav = document.createElement('span');
    fav.className = 'wall-fav';
    fav.textContent = '★';
    card.append(fav);
  }

  card.onclick = () => {
    api.call('update', { wall: item.id }).then(draw);
  };
  return card;
}

function renderWallGalleries(state) {
  const list = state.wallpapers || [];
  const current = state.settings.wall;
  const localGrid = by('local-grid');
  const weGrid = by('we-grid');
  const fallbackSelect = by('fallbackWall');

  localGrid.innerHTML = '';
  weGrid.innerHTML = '';
  fallbackSelect.innerHTML = '';

  for (const item of list) {
    if (item.source === 'wallpaper-engine') {
      weGrid.append(makeWallCard(item, current));
    } else {
      localGrid.append(makeWallCard(item, current));
      const fbOpt = document.createElement('option');
      fbOpt.value = item.id;
      fbOpt.textContent = `${item.label}${item.builtin ? '' : '（导入）'}`;
      fallbackSelect.append(fbOpt);
    }
  }
  fallbackSelect.value = state.settings.fallbackWall || 'Character-Atlas.png';

  const activeItem = list.find(item => item.id === current);
  const favBtn = by('fav-wall');
  favBtn.textContent = activeItem?.favorite ? '★ 已收藏' : '☆ 收藏当前';
  favBtn.classList.toggle('active', Boolean(activeItem?.favorite));
  by('remove-wall').disabled = !activeItem || activeItem.builtin;
}

function updateValueBadges(s) {
  by('v-zoom').textContent = Math.round((s.zoom ?? 1) * 100) + '%';
  by('v-edgeInset').textContent = (s.edgeInset ?? 0) + 'px';
  by('v-positionX').textContent = (s.positionX ?? 50) + '%';
  by('v-positionY').textContent = (s.positionY ?? 50) + '%';
  by('v-scrim').textContent = (s.scrim ?? 26) + '%';
  by('v-wallpaperBlurPx').textContent = (s.wallpaperBlurPx ?? 0) + 'px';
  by('v-wallpaperOpacity').textContent = (s.wallpaperOpacity ?? 100) + '%';
  by('v-blur').textContent = (s.blur ?? 14) + 'px';
  by('v-opacity').textContent = (s.opacity ?? 58) + '%';
  by('v-sidebarOpacity').textContent = (s.sidebarOpacity ?? 0) + '%';
}

function draw(state) {
  if (state.platform === 'darwin') {
    for (const id of ['host', 'restart-host', 'restart-host-btn', 'desktop', 'host-select', 'shortcut-install', 'shortcut-restore']) {
      document.getElementById(id)?.style.setProperty('display', 'none');
    }
    for (const id of ['follow', 'launchAtLogin']) {
      document.getElementById(id)?.closest('label')?.style.setProperty('display', 'none');
    }
  }
  latestState = state;
  by('connection').textContent = state.skinStatus;
  renderWallGalleries(state);

  for (const key of keys) {
    const input = by(key);
    if (!input) continue;
    if (input.type === 'checkbox') input.checked = Boolean(state.settings[key]);
    else if (input !== document.activeElement) input.value = state.settings[key];
  }

  for (const btn of by('msg-style-seg').querySelectorAll('button')) {
    btn.classList.toggle('active', btn.dataset.style === (state.settings.messageStyle || 'dark-tint'));
  }
  for (const btn of by('comp-style-seg').querySelectorAll('button')) {
    btn.classList.toggle('active', btn.dataset.style === (state.settings.composerStyle || 'liquid'));
  }

  by('sidebarOpacity').disabled = Boolean(state.settings.sidebarTransparent);
  by('toggle-fit').textContent = state.settings.fit === 'contain' ? '完整显示' : '全屏铺满';

  const we = state.weStatus || {};
  const weBadge = by('we-status');
  if (!we.installed) {
    weBadge.textContent = '未检测到 WE · 已自动用本地壁纸';
  } else if (state.settings.weOnlyWhenRunning && !we.running) {
    weBadge.textContent = 'WE 未运行 · 已回退本地壁纸';
  } else if (we.activeTitle) {
    weBadge.textContent = `WE ${we.running ? '运行中' : '已就绪'} · ${we.activeTitle}`;
  } else {
    weBadge.textContent = 'WE 已安装 · 未选壁纸';
  }

  by('preview-tone').textContent = state.settings.previewTone === 'light' ? '浅色宿主' : '深色宿主';
  const needsRestart = Boolean(state.skinDetail?.needsRestart);
  by('restart-host').hidden = !needsRestart;
  by('shortcut-restore').hidden = !state.shortcutPatched;
  by('undo-btn').disabled = !state.canUndo;
  by('redo-btn').disabled = !state.canRedo;
  updateValueBadges(state.settings);
  preview(state);
}

for (const btn of by('msg-style-seg').querySelectorAll('button')) {
  btn.onclick = () => api.call('update', { messageStyle: btn.dataset.style }).then(draw);
}
for (const btn of by('comp-style-seg').querySelectorAll('button')) {
  btn.onclick = () => api.call('update', { composerStyle: btn.dataset.style }).then(draw);
}

for (const key of keys) {
  const input = by(key);
  if (!input) continue;
  const send = () => {
    const value =
      input.type === 'checkbox'
        ? input.checked
        : ['range', 'number'].includes(input.type)
          ? Number(input.value)
          : input.value;
    api.call('update', { [key]: value }).then(draw);
  };
  input.onchange = send;
  if (input.type === 'range') {
    input.oninput = () => {
      if (!latestState) return;
      latestState.settings[key] = Number(input.value);
      if (key === 'sidebarOpacity' && Number(input.value) > 0) {
        latestState.settings.sidebarTransparent = false;
        by('sidebarTransparent').checked = false;
      }
      updateValueBadges(latestState.settings);
      preview(latestState);
    };
  }
}

// Drag to pan (always follows hand direction regardless of fit/zoom) + wheel to zoom
let dragPreview = null;
by('preview').onpointerdown = e => {
  if (e.button !== 0 || !latestState || e.target.closest('.preview-toolbar')) return;
  dragPreview = {
    id: e.pointerId,
    sx: e.clientX,
    sy: e.clientY,
    px: latestState.settings.positionX ?? 50,
    py: latestState.settings.positionY ?? 50,
  };
  by('preview').setPointerCapture(e.pointerId);
};
by('preview').onpointermove = e => {
  if (!dragPreview || !latestState) return;
  const dx = e.clientX - dragPreview.sx;
  const dy = e.clientY - dragPreview.sy;
  const slackX = lastDrawGeom.cw - lastDrawGeom.drawW;
  const slackY = lastDrawGeom.ch - lastDrawGeom.drawH;
  const spanX = Math.abs(slackX) >= 4 ? slackX : -lastDrawGeom.cw;
  const spanY = Math.abs(slackY) >= 4 ? slackY : -lastDrawGeom.ch;
  const nx = Math.max(0, Math.min(100, Math.round(dragPreview.px + (dx / spanX) * 100)));
  const ny = Math.max(0, Math.min(100, Math.round(dragPreview.py + (dy / spanY) * 100)));
  latestState.settings.positionX = nx;
  latestState.settings.positionY = ny;
  by('positionX').value = nx;
  by('positionY').value = ny;
  updateValueBadges(latestState.settings);
  preview(latestState);
};
const endPreviewDrag = () => {
  if (!dragPreview || !latestState) return;
  dragPreview = null;
  api.call('update', {
    positionX: latestState.settings.positionX,
    positionY: latestState.settings.positionY,
    __tx: 'drag',
  }).then(draw);
};
by('preview').onpointerup = endPreviewDrag;
by('preview').onpointercancel = endPreviewDrag;

let wheelTimer = null;
by('preview').addEventListener(
  'wheel',
  e => {
    if (!latestState) return;
    e.preventDefault();
    const cur = Number(latestState.settings.zoom ?? 1);
    const next = Math.max(0.6, Math.min(2.2, Math.round((cur + (e.deltaY < 0 ? 0.08 : -0.08)) * 100) / 100));
    latestState.settings.zoom = next;
    by('zoom').value = next;
    updateValueBadges(latestState.settings);
    preview(latestState);
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => api.call('update', { zoom: next }).then(draw), 160);
  },
  { passive: false }
);

const runUndo = () => {
  api.call('undo').then(res => {
    if (res?.state) draw(res.state);
    if (res?.ok) by('result').textContent = '已撤销上一步操作 (Ctrl+Z)';
  });
};
const runRedo = () => {
  api.call('redo').then(res => {
    if (res?.state) draw(res.state);
    if (res?.ok) by('result').textContent = '已重做操作';
  });
};
by('undo-btn').onclick = runUndo;
by('redo-btn').onclick = runRedo;
window.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const tag = e.target?.tagName;
  const type = e.target?.type;
  if (tag === 'TEXTAREA' || (tag === 'INPUT' && ['text', 'number', 'search'].includes(type))) return;
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) {
    e.preventDefault();
    runUndo();
  } else if ((k === 'z' && e.shiftKey) || k === 'y') {
    e.preventDefault();
    runRedo();
  }
});

by('toggle-fit').onclick = () => {
  if (!latestState) return;
  const nextFit = latestState.settings.fit === 'contain' ? 'cover' : 'contain';
  api.call('update', { fit: nextFit }).then(draw);
};
by('preview-tone').onclick = () => {
  if (!latestState) return;
  const nextTone = latestState.settings.previewTone === 'light' ? 'dark' : 'light';
  api.call('update', { previewTone: nextTone }).then(draw);
};
by('next-wall').onclick = () => api.call('next-wall').then(draw);
by('fav-wall').onclick = () => api.call('toggle-favorite').then(draw);
by('import-wall').onclick = async () => {
  const res = await api.call('import-wall');
  if (res?.ok && res.state) {
    draw(res.state);
    by('result').textContent = '已导入并应用新壁纸';
  } else if (res?.error) {
    by('result').textContent = res.error;
  }
};
by('remove-wall').onclick = async () => {
  const res = await api.call('remove-wall');
  if (res?.ok && res.state) {
    draw(res.state);
    by('result').textContent = '已删除导入壁纸';
  } else if (res?.error) {
    by('result').textContent = res.error;
  }
};
by('reset-pos').onclick = () => api.call('reset-wall-pos').then(draw);

by('host').onclick = () => api.call('host');
const triggerRestart = async () => {
  by('result').textContent = '正在请求关闭原有 Grok Bot 并重新挂载调试端口…';
  const res = await api.call('restart-host');
  by('result').textContent = res?.ok ? '已重启 Grok Bot，正在自动接入壁纸皮肤' : res?.error || '重启失败';
};
by('restart-host').onclick = triggerRestart;
by('restart-host-btn').onclick = triggerRestart;

by('shortcut-install').onclick = async () => {
  const res = await api.call('shortcut-install');
  by('result').textContent = res?.ok ? `已备份并配置 ${res.count} 个 Grok Bot 联动快捷方式` : res?.error || '配置快捷方式失败';
};
by('shortcut-restore').onclick = async () => {
  const res = await api.call('shortcut-restore');
  by('result').textContent = res?.ok ? `已恢复 ${res.restored} 个原始快捷方式` : res?.error || '恢复失败';
};

by('desktop').onclick = async () => {
  const result = await api.call('desktop');
  by('result').textContent = result?.ok ? '已将本地壁纸应用为 Windows 桌面壁纸' : 'Windows 桌面壁纸设置失败';
};

api.onUpdate(draw);
api.call('get').then(draw);

for (const side of ['left', 'right']) by(side).onclick = () => api.call('dock', side);
let audition;
by('audition').onclick = () => {
  audition ||= new AudioContext();
  const volume = Number(by('volume').value) / 100;
  for (const [delay, frequency] of [[0, 520], [0.14, 770]]) {
    const time = audition.currentTime + delay;
    const tone = audition.createOscillator();
    const gain = audition.createGain();
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0.065 * volume, time);
    gain.gain.linearRampToValueAtTime(0, time + 0.11);
    tone.connect(gain).connect(audition.destination);
    tone.start(time);
    tone.stop(time + 0.12);
  }
};

api.onQuotaFocus(() => {
  document.querySelector('.tab[data-tab="widget"]')?.click();
  by('manualQuota').scrollIntoView({ block: 'center' });
  by('manualQuota').focus({ preventScroll: true });
});

by('official-usage').onclick = () => api.call('official-usage');

document.getElementById('host-select').onclick=async()=>{
  const result=await window.grokSuite.call('host-select');
  if (!result?.canceled) document.getElementById('host-select-result').textContent=result?.ok?'已保存 Grok Bot 路径':result?.error||'设置失败';
};
