const { randomUUID } = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const { readDesktopStatus, readDevToolsPort, probeHostProcesses } = require('./host-connect.cjs');
const { readWallpaperDataUri } = require('./wallpapers.cjs');
const { getActiveWallpaperEngineItem, listWorkshopWallpapers, readMediaPayload, resolveProjectMedia } = require('./wallpaper-engine.cjs');

function installTheme(theme) {
  const key = '__grokSuiteWallpaper';
  const layerId = 'grok-suite-wallpaper-layer';
  const styleId = 'grok-suite-theme-style';
  if (window[key]) {
    try { window[key].destroy(); } catch {}
  }

  if (
    /\/(login|auth|oauth|signin)(\/|$)/i.test(location.pathname) ||
    document.querySelector('input[type="password"], form[action*="login"]')
  ) {
    window[key]?.destroy();
    return { applied: false, reason: 'protected-auth' };
  }

  if (!document.body || !document.head) {
    return { applied: false, reason: 'waiting-root' };
  }

  const isVideo = theme.mediaKind === 'video';
  let mediaUrl = '';
  if (isVideo) {
    if (theme.videoUrl) {
      if (window.__grokSuiteCachedBlobUrl) {
        try { URL.revokeObjectURL(window.__grokSuiteCachedBlobUrl); } catch {}
        window.__grokSuiteCachedBlobUrl = '';
      }
      window.__grokSuiteCachedVideoUrl = theme.videoUrl;
      window.__grokSuiteCachedSha = theme.imageSha || '';
      mediaUrl = theme.videoUrl;
    } else if (theme.videoBase64) {
      if (window.__grokSuiteCachedBlobUrl) {
        try { URL.revokeObjectURL(window.__grokSuiteCachedBlobUrl); } catch {}
      }
      const bin = atob(theme.videoBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: theme.mime || 'video/mp4' });
      window.__grokSuiteCachedBlobUrl = URL.createObjectURL(blob);
      window.__grokSuiteCachedVideoUrl = '';
      window.__grokSuiteCachedSha = theme.imageSha || '';
      mediaUrl = window.__grokSuiteCachedBlobUrl;
    } else {
      mediaUrl = window.__grokSuiteCachedVideoUrl || window.__grokSuiteCachedBlobUrl || '';
    }
  } else {
    if (theme.src) {
      if (window.__grokSuiteCachedBlobUrl) {
        try { URL.revokeObjectURL(window.__grokSuiteCachedBlobUrl); } catch {}
        window.__grokSuiteCachedBlobUrl = '';
      }
      window.__grokSuiteCachedVideoUrl = '';
      window.__grokSuiteCachedImage = theme.src;
      window.__grokSuiteCachedSha = theme.imageSha || '';
    }
    mediaUrl = theme.src || window.__grokSuiteCachedImage || '';
  }

  if (!mediaUrl) {
    return { applied: false, reason: 'missing-media' };
  }

  const saved = window[key]?.saved || [];
  const seen = new WeakSet();

  function markAttr(el, attr, value = 'true') {
    if (!el) return;
    if (el.getAttribute(attr) === value) return;
    saved.push([el, 'attr', attr, el.getAttribute(attr)]);
    el.setAttribute(attr, value);
  }

  function setVar(el, prop, value) {
    if (!el) return;
    saved.push([el, 'style', prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
    el.style.setProperty(prop, value, 'important');
  }

  function restoreAll(entries) {
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      const el = entry[0];
      if (!el) continue;
      if (entry[1] === 'attr') {
        const [, , attr, prev] = entry;
        if (prev === null) el.removeAttribute(attr);
        else el.setAttribute(attr, prev);
      } else if (entry[1] === 'style') {
        const [, , prop, prev, prio] = entry;
        if (prev) el.style.setProperty(prop, prev, prio);
        else el.style.removeProperty(prop);
      }
    }
    entries.length = 0;
  }

  function detectDark() {
    const dt = (document.documentElement.dataset.theme || '').toLowerCase();
    if (dt.includes('light')) return false;
    if (dt.includes('dark')) return true;
    const cs = (document.documentElement.style.colorScheme || getComputedStyle(document.documentElement).colorScheme || '').toLowerCase();
    if (cs.includes('light')) return false;
    if (cs.includes('dark')) return true;
    const bg = getComputedStyle(document.documentElement).backgroundColor;
    const m = bg.match(/[\d.]+/g);
    if (m && m.length >= 3) {
      return (+m[0] + +m[1] + +m[2]) / 3 < 140;
    }
    return true;
  }

  const dark = detectDark();
  const root = document.documentElement;
  const wallLight = theme.tone === 'light';
  const washRgb = dark ? '24 16 30' : '250 243 227';
  const baseHex = wallLight ? '#f5eedc' : '#1b1121';
  const sidebarRgb = dark ? '28 19 36' : '248 240 225';
  const cardRgb = dark ? '32 22 40' : '255 249 238';
  const inkHex = dark ? '#f6ece8' : '#2a1f24';
  const mutedHex = dark ? '#d7c4c9' : '#6a565d';
  const goldBorder = dark ? 'rgba(222, 184, 118, 0.24)' : 'rgba(176, 134, 68, 0.28)';
  const goldAccent = dark ? '#deb876' : '#9c6e27';

  const blurPx = Math.max(0, Math.min(24, Number(theme.blur ?? 14)));
  const wallBlurPx = Math.max(0, Math.min(24, Number(theme.wallpaperBlurPx ?? 0)));
  const wallOpacity = Math.max(0, Math.min(1, Number(theme.wallpaperOpacity ?? 100) / 100));
  const scrimAlpha = Math.max(0, Math.min(0.85, Number(theme.scrim ?? 28) / 100));
  const cardAlpha = Math.max(0.1, Math.min(0.95, Number(theme.opacity ?? 58) / 100));
  const sidebarTransparent = Boolean(theme.sidebarTransparent) || Number(theme.sidebarOpacity ?? 0) === 0;
  const sidebarAlpha = sidebarTransparent ? 0 : Math.max(0.05, Math.min(0.96, Number(theme.sidebarOpacity ?? 0) / 100));

  function cardStyleCss(modeName, radiusPx) {
    if (modeName === 'transparent') {
      return `
        background: transparent !important;
        background-color: transparent !important;
        background-image: none !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        border: 0 !important;
        box-shadow: none !important;
      `;
    }
    if (modeName === 'dark-tint') {
      const tintBg = dark ? `rgba(16, 14, 22, ${cardAlpha})` : `rgba(252, 247, 238, ${Math.min(0.86, cardAlpha + 0.14)})`;
      const tintBorder = dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(120, 92, 58, 0.16)';
      return `
        background: ${tintBg} !important;
        background-color: ${tintBg} !important;
        background-image: none !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        border: 1px solid ${tintBorder} !important;
        border-radius: ${radiusPx}px !important;
        box-shadow: 0 2px 10px rgba(0, 0, 0, ${dark ? 0.22 : 0.08}) !important;
      `;
    }
    if (modeName === 'liquid') {
      const topSheen = dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.58)';
      const botTint = dark ? `rgba(22, 16, 30, ${Math.max(0.24, cardAlpha * 0.68)})` : `rgba(244, 234, 218, ${Math.max(0.32, cardAlpha * 0.72)})`;
      const borderCol = dark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(180, 142, 86, 0.34)';
      return `
        background-color: transparent !important;
        background-image: linear-gradient(165deg, ${topSheen}, ${botTint}) !important;
        backdrop-filter: blur(${blurPx}px) saturate(135%) !important;
        -webkit-backdrop-filter: blur(${blurPx}px) saturate(135%) !important;
        border: 1px solid ${borderCol} !important;
        border-radius: ${radiusPx}px !important;
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), inset 0 -1px 0 rgba(0, 0, 0, 0.22), 0 8px 24px rgba(8, 6, 14, ${dark ? 0.34 : 0.12}) !important;
      `;
    }
    // 'glass' default
    const glassBg = `rgb(${cardRgb} / ${cardAlpha})`;
    return `
      background: ${glassBg} !important;
      background-color: ${glassBg} !important;
      background-image: none !important;
      backdrop-filter: ${blurPx > 0 ? `blur(${blurPx}px) saturate(118%)` : 'none'} !important;
      -webkit-backdrop-filter: ${blurPx > 0 ? `blur(${blurPx}px) saturate(118%)` : 'none'} !important;
      border: 1px solid ${goldBorder} !important;
      border-radius: ${radiusPx}px !important;
      box-shadow: 0 4px 18px rgba(10, 6, 14, ${dark ? 0.24 : 0.08}) !important;
    `;
  }

  const msgStyle = ['transparent', 'dark-tint', 'glass', 'liquid'].includes(theme.messageStyle) ? theme.messageStyle : 'dark-tint';
  const compStyle = ['transparent', 'dark-tint', 'glass', 'liquid'].includes(theme.composerStyle) ? theme.composerStyle : 'liquid';
  const glassAlpha = cardAlpha;

  const posX = Math.max(0, Math.min(100, Number(theme.positionX ?? 50)));
  const posY = Math.max(0, Math.min(100, Number(theme.positionY ?? 50)));
  const zoom = Math.max(0.6, Math.min(2.2, Number(theme.zoom ?? 1)));
  const edgeInset = Math.max(0, Math.min(60, Number(theme.edgeInset ?? 0)));
  const fit = theme.fit === 'contain' ? 'contain' : 'cover';

  let layer = document.getElementById(layerId);
  let imgLayer;
  let videoLayer;
  let scrimLayer;
  if (!layer) {
    layer = document.createElement('div');
    layer.id = layerId;
    layer.dataset.owner = theme.owner;
    layer.setAttribute('aria-hidden', 'true');
    imgLayer = document.createElement('div');
    imgLayer.className = 'grok-suite-wall-img';
    videoLayer = document.createElement('video');
    videoLayer.className = 'grok-suite-wall-video';
    videoLayer.autoplay = true;
    videoLayer.loop = true;
    videoLayer.muted = true;
    videoLayer.playsInline = true;
    videoLayer.preload = 'auto';
    videoLayer.disablePictureInPicture = true;
    videoLayer.disableRemotePlayback = true;
    scrimLayer = document.createElement('div');
    scrimLayer.className = 'grok-suite-wall-scrim';
    layer.append(imgLayer, videoLayer, scrimLayer);
    document.body.prepend(layer);
  } else {
    imgLayer = layer.querySelector('.grok-suite-wall-img');
    videoLayer = layer.querySelector('.grok-suite-wall-video');
    scrimLayer = layer.querySelector('.grok-suite-wall-scrim');
  }

  if (isVideo) {
    imgLayer.style.display = 'none';
    videoLayer.style.display = 'block';
    if (videoLayer.getAttribute('src') !== mediaUrl && videoLayer.src !== mediaUrl) {
      videoLayer.src = mediaUrl;
    }
    if (!document.hidden && videoLayer.paused) {
      videoLayer.play?.().catch(() => {});
    }
  } else {
    videoLayer.style.display = 'none';
    if (videoLayer.src) {
      videoLayer.pause?.();
      videoLayer.removeAttribute('src');
      videoLayer.load?.();
    }
    imgLayer.style.display = 'block';
    if (!window[key] && theme.motion !== false && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      imgLayer.animate([{ opacity: 0 }, { opacity: wallOpacity }], { duration: 210, easing: 'ease-out' });
    }
  }

  let style = document.getElementById(styleId);
  if (!style) {
    style = document.createElement('style');
    style.id = styleId;
    style.dataset.owner = theme.owner;
    document.head.append(style);
  }

  if (!root.classList.contains('grok-suite-active')) {
    root.classList.add('grok-suite-active');
  }

  const sidebarVar = sidebarTransparent ? 'transparent' : `rgb(${sidebarRgb} / ${sidebarAlpha})`;
  const chromeVar = sidebarTransparent ? 'transparent' : `rgb(${sidebarRgb} / ${Math.min(0.95, sidebarAlpha + 0.06)})`;
  const chromeBorderVar = sidebarTransparent ? 'transparent' : goldBorder;

  if (!window[key]?.varsApplied) {
    const overrides = {
      '--sand-bg-primary': 'transparent',
      '--sand-bg-pane': 'transparent',
      '--sand-border-pane': 'transparent',
      '--sand-bg-sidebar': sidebarVar,
      '--sand-bg-chrome': chromeVar,
      '--sand-border-chrome': chromeBorderVar,
      '--sand-bg-elevated': `rgb(${cardRgb} / ${Math.max(0.86, glassAlpha)})`,
      '--sand-bg-elevated-hover': dark ? 'rgba(54, 38, 64, 0.92)' : 'rgba(245, 232, 208, 0.94)',
      '--sand-transcript-page-focus': 'transparent',
      '--sand-transcript-bubble-agent-fill': 'transparent',
      '--sand-transcript-bubble-user-fill': 'transparent',
      '--sand-border-secondary-translucent': goldBorder,
      '--sand-border-focus-primary': goldAccent,
    };
    for (const [prop, val] of Object.entries(overrides)) {
      setVar(root, prop, val);
    }
  } else {
    root.style.setProperty('--sand-bg-primary', 'transparent', 'important');
    root.style.setProperty('--sand-bg-sidebar', sidebarVar, 'important');
    root.style.setProperty('--sand-bg-chrome', chromeVar, 'important');
    root.style.setProperty('--sand-border-chrome', chromeBorderVar, 'important');
    root.style.setProperty('--sand-bg-elevated', `rgb(${cardRgb} / ${Math.max(0.86, glassAlpha)})`, 'important');
  }

  style.textContent = `
    html.grok-suite-active:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active:not(#\\#):not(#\\#):not(#\\#) body {
      background: transparent !important;
      background-color: transparent !important;
      --sand-bg-primary: transparent !important;
      --sand-bg-pane: transparent !important;
      --sand-transcript-page-focus: transparent !important;
      --sand-transcript-bubble-agent-fill: transparent !important;
      --sand-transcript-bubble-user-fill: transparent !important;
    }
    html.grok-suite-active body { isolation: isolate; }
    html.grok-suite-active #root,
    html.grok-suite-active #app {
      position: relative;
      z-index: 1;
      background: transparent !important;
    }
    #${layerId} {
      position: fixed;
      inset: ${edgeInset}px;
      border-radius: ${edgeInset > 0 ? 16 : 0}px;
      z-index: 0;
      pointer-events: none;
      overflow: hidden;
      background-color: ${baseHex};
    }
    #${layerId} > .grok-suite-wall-img {
      position: absolute;
      inset: 0;
      pointer-events: none;
      background-repeat: no-repeat;
      background-image: ${isVideo ? 'none' : `url(${JSON.stringify(mediaUrl)})`};
      opacity: ${wallOpacity};
      filter: ${wallBlurPx > 0 ? `blur(${wallBlurPx}px)` : 'none'};
      image-rendering: high-quality;
      transform: translate3d(0, 0, 0);
      backface-visibility: hidden;
      will-change: opacity;
      transition: opacity 160ms ease-out;
    }
    #${layerId} > .grok-suite-wall-video {
      position: absolute;
      left: 0;
      top: 0;
      width: 100%;
      height: 100%;
      object-fit: ${fit};
      pointer-events: none;
      opacity: ${wallOpacity};
      filter: ${wallBlurPx > 0 ? `blur(${wallBlurPx}px)` : 'none'};
      image-rendering: high-quality;
      transform: translate3d(0, 0, 0);
      backface-visibility: hidden;
      will-change: transform, opacity;
    }
    #${layerId} > .grok-suite-wall-scrim {
      position: absolute;
      inset: 0;
      pointer-events: none;
      background-color: rgb(${washRgb} / ${scrimAlpha});
    }
    html.grok-suite-active [data-grok-suite-clear="true"]:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-shell:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-onboarding:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-chat:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-chat-stage:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-virtual-transcript:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-virtual-transcript__inner:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-virtual-transcript__row:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-transcript-row:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-row-content:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-message-block:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .ui-scroll-area:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .ui-scroll-area__viewport:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .ui-scroll-area__content:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-chat-input-dock:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-input-area:not(#\\#):not(#\\#):not(#\\#) {
      --sand-bg-primary: transparent !important;
      --sand-bg-pane: transparent !important;
      background: transparent !important;
      background-color: transparent !important;
      background-image: none !important;
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
      border-color: transparent !important;
      box-shadow: none !important;
    }
    html.grok-suite-active [data-grok-suite-sidebar="true"]:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-agents-sidebar:not(#\\#):not(#\\#):not(#\\#) {
      background: ${sidebarTransparent ? 'transparent' : `rgb(${sidebarRgb} / ${sidebarAlpha})`} !important;
      background-color: ${sidebarTransparent ? 'transparent' : `rgb(${sidebarRgb} / ${sidebarAlpha})`} !important;
      background-image: ${sidebarTransparent ? 'none' : 'linear-gradient(180deg, rgba(222, 184, 118, 0.06), transparent 45%)'} !important;
      backdrop-filter: ${sidebarTransparent || blurPx === 0 ? 'none' : `blur(${blurPx}px) saturate(118%)`} !important;
      -webkit-backdrop-filter: ${sidebarTransparent || blurPx === 0 ? 'none' : `blur(${blurPx}px) saturate(118%)`} !important;
      border-color: ${sidebarTransparent ? 'transparent' : goldBorder} !important;
      box-shadow: ${sidebarTransparent ? 'none' : 'none'} !important;
    }
    html.grok-suite-active [data-grok-suite-chrome="true"]:not(#\\#):not(#\\#):not(#\\#) {
      background-color: ${sidebarTransparent ? 'transparent' : `rgb(${sidebarRgb} / ${Math.min(0.95, sidebarAlpha + 0.04)})`} !important;
      backdrop-filter: ${sidebarTransparent || blurPx === 0 ? 'none' : `blur(${blurPx}px)`} !important;
      -webkit-backdrop-filter: ${sidebarTransparent || blurPx === 0 ? 'none' : `blur(${blurPx}px)`} !important;
      border-color: ${sidebarTransparent ? 'transparent' : goldBorder} !important;
    }
    html.grok-suite-active [data-grok-suite-composer="true"]:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active form.sand-prompt-form:not(#\\#):not(#\\#):not(#\\#) {
      ${cardStyleCss(compStyle, 18)}
    }
    html.grok-suite-active [data-grok-suite-composer-inner="true"]:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-kit-message-input-frame:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-prompt-pad:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-prompt-content:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-prompt-field-host:not(#\\#):not(#\\#):not(#\\#) {
      background-color: transparent !important;
      background-image: none !important;
      color: ${inkHex} !important;
    }
    html.grok-suite-active [data-grok-suite-segment="true"]:not(#\\#):not(#\\#):not(#\\#),
    html.grok-suite-active .sand-message:not(#\\#):not(#\\#):not(#\\#) {
      ${cardStyleCss(msgStyle, 14)}
    }
    html.grok-suite-active [data-grok-suite-protect="true"]:not(#\\#):not(#\\#):not(#\\#) {
      background-color: var(--grok-suite-native-bg, ${dark ? '#18141d' : '#fffaf3'}) !important;
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
    }
    html.grok-suite-active :is([role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], .monaco-editor, .cm-editor, .xterm, .integrated-terminal) {
      --sand-bg-primary: ${dark ? '#18141d' : '#fffaf3'};
    }
    html.grok-suite-active :is([role="dialog"], [role="menu"], [role="listbox"]):not(#\\#):not(#\\#):not(#\\#) {
      background-color: var(--sand-bg-elevated, ${dark ? 'rgba(28, 20, 36, 0.94)' : 'rgba(255, 250, 243, 0.96)'}) !important;
      border-color: ${goldBorder} !important;
      box-shadow: 0 12px 32px rgba(10, 6, 14, 0.38) !important;
    }
    html.grok-suite-active :is(button, a, input, textarea, [contenteditable="true"]):focus-visible {
      outline: 2px solid ${goldAccent} !important;
      outline-offset: 2px;
    }
    html.grok-suite-active .sand-onboarding main > * {
      text-shadow: ${dark ? '0 1px 10px rgba(14, 8, 20, 0.72)' : '0 1px 8px rgba(255, 248, 236, 0.8)'};
    }
    html.grok-suite-active .grok-suite-muted-hint { color: ${mutedHex}; }
    @media (prefers-reduced-motion: reduce) {
      #${layerId} > .grok-suite-wall-img { transition: none !important; }
    }
  `;

  const PROTECT_SELECTOR =
    '.monaco-editor, .cm-editor, .xterm, .integrated-terminal, pre, code, [role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"]';

  function isTransparent(bg) {
    return !bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)';
  }

  function scanSurfaces() {
    for (let i = saved.length - 1; i >= 0; i--) {
      if (saved[i][0] && !saved[i][0].isConnected && saved[i][0] !== root) {
        saved.splice(i, 1);
      }
    }

    const rootWrap = document.getElementById('root') || document.getElementById('app') || document.body;
    const vw = window.innerWidth || 1000;
    const vh = window.innerHeight || 700;

    // 1. Clear main structural wrappers, onboarding & outer transcript rows (NOT inner .sand-message)
    for (const el of document.querySelectorAll('#root, #root > div, .sand-onboarding, main, [role="main"], .sand-virtual-transcript__row, .sand-transcript-row, .sand-row-content, .sand-message-block')) {
      if (el.id === layerId || el.closest(PROTECT_SELECTOR)) continue;
      markAttr(el, 'data-grok-suite-clear');
      seen.add(el);
      let p = el.parentElement;
      while (p && p !== document.body && p !== root) {
        if (!p.closest(PROTECT_SELECTOR)) {
          markAttr(p, 'data-grok-suite-clear');
          seen.add(p);
        }
        p = p.parentElement;
      }
    }

    // 2. Sidebar detection (both left rail & collapsible sidebars)
    for (const el of document.querySelectorAll('aside, nav, [role="complementary"], [data-sidebar], [data-testid*="sidebar"], .sand-agents-sidebar, .sand-info-pane__inner')) {
      if (el.closest(PROTECT_SELECTOR)) continue;
      const r = el.getBoundingClientRect();
      if (r.height > vh * 0.35 && r.width > 30 && r.width < vw * 0.45) {
        markAttr(el, 'data-grok-suite-sidebar');
        seen.add(el);
      }
    }

    // 3. Composer detection (.ProseMirror / contenteditable / textarea)
    let composerFound = false;
    const editors = [...document.querySelectorAll('.ProseMirror, [role="textbox"][contenteditable="true"], textarea')];
    for (const edit of editors) {
      if (edit.closest(PROTECT_SELECTOR)) continue;
      const er = edit.getBoundingClientRect();
      if (er.width < 120 || er.height < 18) continue;
      let box = edit.closest('form');
      if (!box) {
        let p = edit.parentElement;
        while (p && p !== rootWrap && p !== document.body) {
          const pr = p.getBoundingClientRect();
          const cs = getComputedStyle(p);
          if (pr.width >= 240 && pr.width < vw * 0.9 && pr.height >= 48 && pr.height <= 420 && parseFloat(cs.borderRadius) >= 10) {
            box = p;
            break;
          }
          p = p.parentElement;
        }
      }
      if (box && !box.closest(PROTECT_SELECTOR)) {
        markAttr(box, 'data-grok-suite-composer');
        seen.add(box);
        composerFound = true;
        let cur = edit;
        while (cur && cur !== box) {
          markAttr(cur, 'data-grok-suite-composer-inner');
          seen.add(cur);
          cur = cur.parentElement;
        }
      }
    }

    // 4. Inner message bubble ONLY (.sand-message or innermost article — never full-width transcript rows)
    const candidateMessages = document.querySelectorAll('.sand-message, [data-message-author-role], [data-testid*="message"], [role="article"], article');
    for (const msg of candidateMessages) {
      if (msg.closest(PROTECT_SELECTOR) || msg.closest('[data-grok-suite-composer="true"]')) continue;
      if (msg.classList.contains('sand-transcript-row') || msg.classList.contains('sand-virtual-transcript__row')) continue;
      if (msg.querySelector('.sand-message, [role="article"]')) continue;
      const mr = msg.getBoundingClientRect();
      if (mr.width < 60 || mr.height < 20) continue;
      markAttr(msg, 'data-grok-suite-segment');
      seen.add(msg);
    }

    // 5. Generic opaque pane / header / sidebar / code protection scan
    for (const el of rootWrap.querySelectorAll('div, section, header, aside, nav, pre, code')) {
      if (seen.has(el) || el.id === layerId || el.closest('#' + layerId)) continue;
      if (el.matches(PROTECT_SELECTOR)) {
        const bg = getComputedStyle(el).backgroundColor;
        if (!isTransparent(bg)) {
          el.style.setProperty('--grok-suite-native-bg', bg);
          markAttr(el, 'data-grok-suite-protect');
        }
        continue;
      }
      if (el.closest(PROTECT_SELECTOR) || el.closest('[data-grok-suite-composer="true"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const bg = getComputedStyle(el).backgroundColor;
      if (isTransparent(bg)) continue;

      if (r.top <= 12 && r.height >= 28 && r.height <= 96 && r.width >= vw * 0.45) {
        markAttr(el, 'data-grok-suite-chrome');
        seen.add(el);
      } else if (r.left <= 48 && r.width >= 36 && r.width <= vw * 0.34 && r.height >= vh * 0.5) {
        markAttr(el, 'data-grok-suite-sidebar');
        seen.add(el);
      } else if (r.width >= vw * 0.45 && r.height >= vh * 0.45) {
        markAttr(el, 'data-grok-suite-clear');
        seen.add(el);
      }
    }

    return {
      clearCount: document.querySelectorAll('[data-grok-suite-clear="true"]').length,
      sidebarCount: document.querySelectorAll('[data-grok-suite-sidebar="true"]').length,
      segmentCount: document.querySelectorAll('[data-grok-suite-segment="true"]').length,
      composerFound,
    };
  }

  let rafId = 0;
  let scanTimer = 0;
  let observer = window[key]?.observer;
  if (!observer) {
    observer = new MutationObserver(mutations => {
      if (scanTimer || !mutations.some(m => m.addedNodes.length || m.removedNodes.length)) return;
      scanTimer = setTimeout(() => {
        scanTimer = 0;
        if (window[key]?.owner === theme.owner) scanSurfaces();
      }, 200);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function applyMediaGeometry(nw, nh) {
    if (!nw || !nh) return;
    const rect = layer.getBoundingClientRect();
    const cw = Math.max(1, rect.width || window.innerWidth - edgeInset * 2);
    const ch = Math.max(1, rect.height || window.innerHeight - edgeInset * 2);
    const baseScale = fit === 'cover' ? Math.max(cw / nw, ch / nh) : Math.min(cw / nw, ch / nh);
    const drawW = Math.round(nw * baseScale * zoom);
    const drawH = Math.round(nh * baseScale * zoom);
    const left = Math.round((cw - drawW) * (posX / 100));
    const top = Math.round((ch - drawH) * (posY / 100));
    if (isVideo) {
      videoLayer.style.width = `${drawW}px`;
      videoLayer.style.height = `${drawH}px`;
      videoLayer.style.left = `${left}px`;
      videoLayer.style.top = `${top}px`;
    } else {
      imgLayer.style.backgroundSize = `${drawW}px ${drawH}px`;
      imgLayer.style.backgroundPosition = `${left}px ${top}px`;
    }
  }

  let naturalW = 0;
  let naturalH = 0;
  function updateMediaGeometry() {
    if (isVideo) {
      if (videoLayer.videoWidth && videoLayer.videoHeight) {
        naturalW = videoLayer.videoWidth;
        naturalH = videoLayer.videoHeight;
        applyMediaGeometry(naturalW, naturalH);
      }
      return;
    }
    if (window.__grokSuiteImgMeta?.url === mediaUrl) {
      naturalW = window.__grokSuiteImgMeta.w;
      naturalH = window.__grokSuiteImgMeta.h;
      applyMediaGeometry(naturalW, naturalH);
      return;
    }
    const probeImg = new Image();
    probeImg.onload = () => {
      window.__grokSuiteImgMeta = { url: mediaUrl, w: probeImg.naturalWidth, h: probeImg.naturalHeight };
      naturalW = probeImg.naturalWidth;
      naturalH = probeImg.naturalHeight;
      applyMediaGeometry(naturalW, naturalH);
    };
    probeImg.src = mediaUrl;
    // Immediate fallback until probeImg decodes
    imgLayer.style.backgroundSize = fit;
    imgLayer.style.backgroundPosition = `${posX}% ${posY}%`;
  }

  if (isVideo) {
    videoLayer.onloadedmetadata = () => updateMediaGeometry();
  }
  updateMediaGeometry();

  if (window[key]?.onResize) {
    window.removeEventListener('resize', window[key].onResize);
  }
  if (window[key]?.onVisChange) {
    document.removeEventListener('visibilitychange', window[key].onVisChange);
  }
  const onResize = () => {
    if (naturalW && naturalH) applyMediaGeometry(naturalW, naturalH);
    else updateMediaGeometry();
  };
  const onVisChange = () => {
    if (!isVideo) return;
    if (document.hidden) videoLayer.pause?.();
    else videoLayer.play?.().catch(() => {});
  };
  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisChange);

  const metrics = scanSurfaces();
  const statusObj = {
    applied: true,
    theme: dark ? 'dark' : 'light',
    wallTone: wallLight ? 'light' : 'dark',
    mediaKind: isVideo ? 'video' : 'image',
    ...metrics,
  };

  window[key] = {
    owner: theme.owner,
    signature: theme.signature,
    imageSha: theme.imageSha || '',
    varsApplied: true,
    saved,
    observer,
    onResize,
    onVisChange,
    status: () => statusObj,
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      observer.disconnect();
      clearTimeout(scanTimer);
      videoLayer.pause?.();
      videoLayer.removeAttribute('src');
      videoLayer.load?.();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisChange);
      if (window.__grokSuiteCachedBlobUrl) {
        try { URL.revokeObjectURL(window.__grokSuiteCachedBlobUrl); } catch {}
        window.__grokSuiteCachedBlobUrl = '';
      }
      window.__grokSuiteCachedVideoUrl = '';
      restoreAll(saved);
      layer.remove();
      style.remove();
      root.classList.remove('grok-suite-active');
      delete window[key];
      return { removed: true };
    },
  };

  return statusObj;
}

function httpGetJson(url, timeoutMs = 1300) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, res => {
      let body = '';
      res.on('data', chunk => {
        body += chunk;
      });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('调试端口请求超时')));
    req.on('error', reject);
  });
}

async function evaluate(url, expression) {
  const ws = new WebSocket(url);
  return new Promise((resolve, reject) => {
    let settled = false;
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      if (error) reject(error);
      else resolve(value);
    }
    const timer = setTimeout(() => finish(new Error('宿主连接超时')), 15000);
    ws.addEventListener(
      'open',
      () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } })),
      { once: true }
    );
    ws.addEventListener('error', () => finish(new Error('宿主调试连接不可用')), { once: true });
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) return;
      const result = message.result;
      if (!result || result.exceptionDetails) finish(new Error('宿主页面拒绝应用皮肤'));
      else finish(null, result.result?.value);
    });
  });
}

function isTargetPage(target, port) {
  if (!target || target.type !== 'page') return false;
  const wsUrl = target.webSocketDebuggerUrl || '';
  if (!new RegExp(`^ws://127\\.0\\.0\\.1:${port}/devtools/page/`).test(wsUrl)) return false;
  const url = target.url || '';
  if (/^devtools:\/\//i.test(url)) return false;
  if (/^https:\/\/(?:accounts|auth|login)\./i.test(url)) return false;
  const title = target.title || '';
  return (
    /grok/i.test(title) ||
    (/^file:/i.test(url) && /Grok(?:%20|\s)*Bot/i.test(url)) ||
    /^(?:app:|https:\/\/grok\.com(?:\/|$))/.test(url)
  );
}

async function resolveWallpaperMedia(settings, assets, userWallDir, isWeRunning) {
  // 1. Wallpaper Engine auto-follow or pinned workshop item
  const wantWeAuto = settings.linkWallpaperEngine && settings.wall === 'we:auto';
  const wantWeItem = typeof settings.wall === 'string' && settings.wall.startsWith('we:') && settings.wall !== 'we:auto';

  if (wantWeAuto || wantWeItem) {
    const activeWe = await getActiveWallpaperEngineItem({ extractScene: wantWeAuto });
    const canUseWe = !settings.weOnlyWhenRunning || isWeRunning;
    if (wantWeAuto && activeWe.available && canUseWe) {
      const media = readMediaPayload(activeWe.mediaPath);
      if (media) {
        return {
          ...media,
          source: 'wallpaper-engine',
          label: activeWe.title,
          tone: 'dark',
          wallKey: activeWe.id,
        };
      }
    }
    if (wantWeItem && activeWe.workshopDir) {
      const workshopId = settings.wall.slice(3);
      const folderPath = path.join(activeWe.workshopDir, workshopId);
      const item = resolveProjectMedia(folderPath, { extractScene: true });
      if (item) {
        const media = readMediaPayload(item.mediaPath);
        if (media) {
          return {
            ...media,
            source: 'wallpaper-engine',
            label: item.title,
            tone: 'dark',
            wallKey: settings.wall,
          };
        }
      }
    }
  }

  // 2. Fallback to local Grok wallpapers (3 built-ins + user imports)
  const fallbackId = settings.wall && !settings.wall.startsWith('we:') ? settings.wall : settings.fallbackWall || 'Character-Atlas.png';
  if (fallbackId === 'Obsidian-Spectral.png' && settings.motion !== false) {
    const video = readMediaPayload(path.join(assets, 'wallpapers', 'Obsidian-Spectral.mp4'));
    if (video) return { ...video, source: 'local', label: fallbackId, tone: 'dark', wallKey: fallbackId };
  }
  const localEntry = readWallpaperDataUri(fallbackId, assets, userWallDir) || readWallpaperDataUri('Character-Atlas.png', assets, userWallDir);
  if (!localEntry) return null;
  const tone = fallbackId === 'Character-Atlas.png' || fallbackId === 'Character-Atlas-Side.png' ? 'light' : 'dark';
  return {
    ...localEntry,
    kind: 'image',
    source: 'local',
    label: fallbackId,
    tone,
    wallKey: fallbackId,
  };
}

async function checkWallpaperEngineRunning() {
  const { execFile } = require('node:child_process');
  const { promisify } = require('node:util');
  try {
    const { stdout } = await promisify(execFile)(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', "@(Get-Process -Name 'wallpaper32','wallpaper64' -ErrorAction SilentlyContinue).Count"],
      { windowsHide: true, timeout: 2500 }
    );
    return Number(String(stdout).trim()) > 0;
  } catch {
    return false;
  }
}

class Skin {
  constructor(port, assets, settings, report, getUserWallDir) {
    Object.assign(this, { port, assets, settings, report, getUserWallDir, owner: randomUUID() });
    this.readDevToolsPort = readDevToolsPort;
    this.painted = new Set();
    this.lastDetail = { connected: false, hostRunning: false, debugPort: null, needsRestart: false };
    this.weStatus = { installed: false, running: false, activeTitle: null, source: 'local' };
  }

  start({ fast = false } = {}) {
    if (!this.timer) this.timer = setInterval(() => this.tick(), 5000);
    if (fast) this.fastUntil = Date.now() + 8000;
    this.tick();
  }

  tick() {
    if (this.pending || this.stopping) return;
    clearTimeout(this.retryTimer);
    const fast = Date.now() < this.fastUntil;
    this.pending = this.apply(fast).then(waiting => {
      if (waiting && Date.now() < this.fastUntil && !this.stopping) {
        this.retryTimer = setTimeout(() => this.tick(), 180);
      }
    }).finally(() => {
      this.pending = null;
    });
  }

  refreshWallpaperEngineStatus(checkRunning) {
    if (this.wePending) return this.wePending;
    this.wePending = Promise.all([
      getActiveWallpaperEngineItem(),
      checkRunning ? checkWallpaperEngineRunning() : this.weStatus.running,
    ]).then(([active, running]) => {
      Object.assign(this.weStatus, {
        installed: Boolean(active.installDir),
        running,
        activeTitle: active.available ? active.title : null,
        activeKind: active.available ? active.kind : null,
        activeType: active.available ? active.weType : null,
      });
    }).catch(() => {}).finally(() => {
      this.wePending = null;
    });
    return this.wePending;
  }

  async discoverTargets() {
    const candidatePorts = [];
    const activePort = this.readDevToolsPort();
    if (activePort) candidatePorts.push(activePort);
    if (!this.processProbeAt || Date.now() - this.processProbeAt > 30000) {
      this.processProbeAt = Date.now();
      this.processPorts = (await probeHostProcesses()).map(p => p.debugPort).filter(Boolean);
    }
    for (const port of this.processPorts || []) if (!candidatePorts.includes(port)) candidatePorts.push(port);
    if (this.port && !candidatePorts.includes(this.port)) candidatePorts.push(this.port);
    for (const p of candidatePorts) {
      try {
        const targets = await httpGetJson(`http://127.0.0.1:${p}/json/list`, 1200);
        if (Array.isArray(targets)) return { port: p, targets };
      } catch {}
    }
    return null;
  }

  async apply(fast) {
    const settings = this.settings();
    try {
      const discovered = await this.discoverTargets();
      if (!discovered) {
        if (fast) return true;
        const procs = await probeHostProcesses();
        const desktopStatus = readDesktopStatus();
        if (procs.length > 0) {
          const hasPort = procs.some(p => p.debugPort);
          this.lastDetail = {
            connected: false,
            hostRunning: true,
            debugPort: null,
            needsRestart: true,
            pid: procs[0].pid,
            version: desktopStatus?.appVersion || null,
          };
          this.report(
            hasPort
              ? '检测到 Grok Bot 正在启动调试端口，请稍候…'
              : '检测到 Grok Bot 已在运行（未带调试端口）· 点击「重启并接入皮肤」即可挂载壁纸'
          );
        } else {
          this.lastDetail = { connected: false, hostRunning: false, debugPort: null, needsRestart: false };
          this.report('等待 Grok Bot 启动 · 点击「联动启动 Grok Bot」可一键拉起');
        }
        return;
      }

      const { port, targets } = discovered;
      const pages = targets.filter(target => isTargetPage(target, port));
      const desktopStatus = readDesktopStatus();
      const ver = desktopStatus?.appVersion ? ` ${desktopStatus.appVersion}` : '';

      if (!pages.length) {
        this.lastDetail = { connected: true, hostRunning: true, debugPort: port, needsRestart: false };
        this.report(`调试端口 ${port} 已通 · 未识别 Grok Bot 主页面`);
        return true;
      }

      const needsWeProcess = settings.wall.startsWith('we:') && settings.weOnlyWhenRunning;
      const weStatus = settings.linkWallpaperEngine || settings.wall.startsWith('we:')
        ? this.refreshWallpaperEngineStatus(true) : Promise.resolve();
      if (needsWeProcess) await weStatus;
      const media = await resolveWallpaperMedia(settings, this.assets, this.getUserWallDir?.(), this.weStatus.running);
      if (!media) {
        this.report('未找到当前选中的壁纸文件');
        return;
      }

      this.weStatus.activeSource = media.source;
      this.weStatus.activeLabel = media.label;

      const {
        fit,
        blur,
        wallpaperBlurPx,
        wallpaperOpacity,
        opacity,
        sidebarOpacity,
        sidebarTransparent,
        messageStyle,
        composerStyle,
        edgeInset,
        scrim,
        positionX,
        positionY,
        zoom,
      } = settings;

      const owner = this.owner;
      const signature = JSON.stringify({
        skinRev: '20261211-health-v2',
        wall: media.wallKey,
        imageSha: media.sha256,
        mediaKind: media.kind,
        tone: media.tone,
        fit,
        blur,
        wallpaperBlurPx,
        wallpaperOpacity,
        opacity,
        sidebarOpacity,
        sidebarTransparent,
        messageStyle,
        composerStyle,
        edgeInset,
        scrim,
        positionX,
        positionY,
        zoom,
      });

      let applied = false;
      let lastResult = null;
      for (const page of pages) {
        const url = page.webSocketDebuggerUrl;
        const probe = await evaluate(
          url,
          '({ sig: window.__grokSuiteWallpaper?.signature || null, sha: window.__grokSuiteWallpaper?.imageSha || "", healthy: !!document.getElementById("grok-suite-wallpaper-layer")?.isConnected && !!document.getElementById("grok-suite-theme-style")?.isConnected && document.documentElement.classList.contains("grok-suite-active") && !document.querySelector("#grok-suite-wallpaper-layer video")?.error })'
        );
        if (!settings.skin) {
          if (probe?.sig) await this.remove(url);
          continue;
        }
        if (probe?.sig === signature && probe?.healthy) {
          this.painted.add(url);
          applied = true;
          continue;
        }
        const payload = {
          owner,
          signature,
          imageSha: media.sha256,
          mediaKind: media.kind,
          motion: settings.motion,
          mime: media.mime,
          tone: media.tone,
          fit,
          blur,
          wallpaperBlurPx,
          wallpaperOpacity,
          opacity,
          sidebarOpacity,
          sidebarTransparent,
          messageStyle,
          composerStyle,
          edgeInset,
          scrim,
          positionX,
          positionY,
          zoom,
        };
        { // A full reinstall owns fresh observers and always receives its media.
          const isFilePage = /^file:/i.test(page.url || '');
          if (media.kind === 'video') {
            if (isFilePage && media.fileUrl) {
              payload.videoUrl = media.fileUrl;
            } else if (media.base64) {
              payload.videoBase64 = media.base64;
            } else if (media.filePath) {
              const fs = require('node:fs');
              const st = fs.statSync(media.filePath);
              if (st.size <= 36 * 1024 * 1024) payload.videoBase64 = fs.readFileSync(media.filePath).toString('base64');
            }
          } else {
            if (isFilePage && media.fileUrl && !media.dataUri) {
              payload.src = media.fileUrl;
            } else {
              payload.src = media.dataUri || media.fileUrl;
            }
          }
        }
        const install = `(${installTheme.toString()})(theme)`;
        const res = await evaluate(url, `(async theme => {
          if (!window.__grokSuiteWallpaper && theme.mediaKind === 'image' && theme.src && document.body) {
            const image = new Image();
            image.src = theme.src;
            let timeout;
            try {
              await Promise.race([
                image.decode(),
                new Promise((_, reject) => { timeout = setTimeout(reject, 1800); }),
              ]);
              window.__grokSuiteImgMeta = { url: theme.src, w: image.naturalWidth, h: image.naturalHeight };
            } catch {
              return { applied: false, reason: 'image-not-ready' };
            } finally {
              clearTimeout(timeout);
            }
          }
          return ${install};
        })(${JSON.stringify(payload)})`);
        if (res?.applied) {
          this.painted.add(url);
          applied = true;
          lastResult = res;
        }
      }

      this.lastDetail = {
        connected: true,
        hostRunning: true,
        debugPort: port,
        needsRestart: false,
        applied,
        version: desktopStatus?.appVersion || null,
        source: media.source,
      };

      const sourceTag = media.source === 'wallpaper-engine' ? `WE 联动·${media.label}` : `本地壁纸`;
      if (!settings.skin) {
        this.report(`已连接 Grok Bot${ver}（端口 ${port}）· 宿主皮肤已关闭并恢复原貌`);
      } else if (applied) {
        const detailHint = lastResult?.composerFound ? '侧栏透明 + 输入/文字磨砂' : '已透明化主视区';
        this.report(`已连接 Grok Bot${ver} · ${sourceTag}（${detailHint}）`);
      } else {
        this.report(`已连接 Grok Bot${ver} · 当前页面受保护或未应用`);
      }
    } catch {
      this.report('等待调试连接 · 可点击「重启并接入皮肤」');
      return true;
    }
    return settings.skin && !this.lastDetail.applied;
  }

  async remove(url) {
    const owner = JSON.stringify(this.owner);
    await evaluate(url, `if(window.__grokSuiteWallpaper?.owner===${owner}) window.__grokSuiteWallpaper.destroy()`);
    this.painted.delete(url);
  }

  async stop() {
    this.stopping = true;
    clearInterval(this.timer);
    clearTimeout(this.retryTimer);
    await this.pending;
    await Promise.allSettled([...this.painted].map(url => this.remove(url)));
  }
}

module.exports = { Skin, installTheme, isTargetPage, resolveWallpaperMedia, checkWallpaperEngineRunning };
