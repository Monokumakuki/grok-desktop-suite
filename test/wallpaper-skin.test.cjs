const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  BUILTIN_WALLPAPERS,
  importWallpaper,
  isValidWallpaperId,
  listWallpapers,
  nextWallpaperId,
  readWallpaperDataUri,
  removeWallpaper,
  resolveWallpaperPath,
} = require('../src/wallpapers.cjs');
const { isTargetPage, resolveWallpaperMedia } = require('../src/skin.cjs');
const { parseLibraryFolders, findSelectedWallpaperEntry, resolveProjectMedia } = require('../src/wallpaper-engine.cjs');

const assetsDir = path.join(__dirname, '../assets');

test('builtin wallpapers exist and cycle cleanly', () => {
  const list = listWallpapers(assetsDir, null, ['Couture.png']);
  assert.equal(list.length, BUILTIN_WALLPAPERS.length);
  assert.equal(list.find(i => i.id === 'Couture.png')?.favorite, true);
  assert.equal(nextWallpaperId(list, 'Character-Atlas.png'), 'Character-Atlas-Side.png');
  assert.equal(nextWallpaperId(list, 'Couture.png'), 'Obsidian-Spectral.png');
  assert.equal(nextWallpaperId(list, 'Obsidian-Spectral.png'), 'Character-Atlas.png');
});

test('custom wallpaper import, resolution, and deletion guardrails', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-wall-test-'));
  try {
    const srcImg = path.join(tmpDir, 'sample.png');
    fs.copyFileSync(path.join(assetsDir, '03-蝙蝠结.png'), srcImg);
    const id = importWallpaper(srcImg, path.join(tmpDir, 'walls'));
    assert.ok(isValidWallpaperId(id));
    const resolved = resolveWallpaperPath(id, assetsDir, path.join(tmpDir, 'walls'));
    assert.ok(resolved && fs.existsSync(resolved));
    const uri = readWallpaperDataUri(id, assetsDir, path.join(tmpDir, 'walls'));
    assert.ok(uri?.dataUri.startsWith('data:image/png;base64,'));
    assert.equal(resolveWallpaperPath('../secret.png', assetsDir, path.join(tmpDir, 'walls')), null);
    assert.equal(removeWallpaper('Couture.png', path.join(tmpDir, 'walls')), false);
    assert.equal(removeWallpaper(id, path.join(tmpDir, 'walls')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isTargetPage accepts Grok Bot renderer and rejects devtools/auth', () => {
  assert.equal(
    isTargetPage(
      {
        type: 'page',
        title: 'New Chat',
        url: 'file:///H:/Grok/Grok%20Bot/resources/app.asar/dist/renderer/index.html',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9239/devtools/page/ABC',
      },
      9239
    ),
    true
  );
  assert.equal(
    isTargetPage(
      {
        type: 'page',
        title: 'DevTools',
        url: 'devtools://devtools/bundled/inspector.html',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9239/devtools/page/ABC',
      },
      9239
    ),
    false
  );
  assert.equal(
    isTargetPage(
      {
        type: 'page',
        title: 'Sign in',
        url: 'https://accounts.x.ai/login',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9239/devtools/page/ABC',
      },
      9239
    ),
    false
  );
});

test('wallpaper-engine VDF parsing, profile lookup, and local fallback', async () => {
  const libs = parseLibraryFolders('"libraryfolders" { "0" { "path" "G:\\\\Steam" } "1" { "path" "F:\\\\SteamLibrary" } }');
  assert.deepEqual(libs, ['G:\\Steam', 'F:\\SteamLibrary']);

  const picked = findSelectedWallpaperEntry({
    17870: { general: { wallpaperconfig: { selectedwallpapers: { Monitor0: { file: 'F:/SteamLibrary/steamapps/workshop/content/431960/123/scene.pkg' } } } } },
  });
  assert.equal(picked?.monitor, 'Monitor0');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-we-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'project.json'), JSON.stringify({ type: 'video', title: 'TestVid', file: 'bg.mp4', preview: 'preview.jpg' }));
    fs.writeFileSync(path.join(tmpDir, 'bg.mp4'), Buffer.from('fake-mp4'));
    const media = resolveProjectMedia(tmpDir);
    assert.equal(media?.kind, 'video');
    assert.equal(media?.title, 'TestVid');
    const { readMediaPayload } = require('../src/wallpaper-engine.cjs');
    const payload = readMediaPayload(media.mediaPath);
    assert.equal(payload?.kind, 'video');
    assert.ok(payload?.fileUrl.startsWith('file:///'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Fallback when weOnlyWhenRunning=true and isWeRunning=false
  const fb = await resolveWallpaperMedia(
    { linkWallpaperEngine: true, weOnlyWhenRunning: true, wall: 'we:auto', fallbackWall: 'Couture.png' },
    assetsDir,
    null,
    false
  );
  assert.equal(fb?.source, 'local');
  assert.equal(fb?.wallKey, 'Couture.png');
});

test('we-scene-extractor parses PKGV0001 and decodes TEXB0004 RGBA & compressed PNG/LZ4', () => {
  const { parsePkg, decodeTexBuffer, lz4BlockDecompress, extractSceneMedia } = require('../src/we-scene-extractor.cjs');

  // 1) LZ4 block decompression (literal-only block of 5 bytes "hello")
  const lz4In = Buffer.from([0x50, ...Buffer.from('hello')]);
  assert.equal(lz4BlockDecompress(lz4In, 5).toString('utf8'), 'hello');

  // 2) Synthetic TEXV0005 / TEXI0001 / TEXB0004 (fmt=0 uncompressed 2x2 RGBA)
  function buildTex(width, height, fmt, payload, { isLz4 = 0, fif = 0, mipW = width, mipH = height } = {}) {
    const parts = [];
    const pushStr = (s) => {
      const b = Buffer.from(s + '\0', 'ascii');
      parts.push(b);
    };
    pushStr('TEXV0005');
    pushStr('TEXI0001');
    const hdr = Buffer.alloc(28);
    hdr.writeInt32LE(fmt, 0);
    hdr.writeInt32LE(0, 4); // flags
    hdr.writeInt32LE(width, 8);
    hdr.writeInt32LE(height, 12);
    hdr.writeInt32LE(width, 16);
    hdr.writeInt32LE(height, 20);
    hdr.writeInt32LE(0, 24);
    parts.push(hdr);
    pushStr('TEXB0004');
    const texb = Buffer.alloc(16);
    texb.writeInt32LE(1, 0); // imageCount
    texb.writeInt32LE(fif, 4); // freeImageFormat
    texb.writeInt32LE(0, 8); // isMp4
    texb.writeInt32LE(1, 12); // mipCount
    parts.push(texb);
    const mip = Buffer.alloc(20);
    mip.writeInt32LE(mipW, 0);
    mip.writeInt32LE(mipH, 4);
    mip.writeInt32LE(isLz4, 8);
    mip.writeInt32LE(payload.length, 12); // uncompSize
    mip.writeInt32LE(payload.length, 16); // dataSize
    parts.push(mip);
    parts.push(payload);
    return Buffer.concat(parts);
  }

  const rgba = Buffer.from([
    255, 0, 0, 255,  0, 255, 0, 255,
    0, 0, 255, 255,  255, 255, 255, 255,
  ]);
  const texBuf = buildTex(2, 2, 0, rgba);
  const decoded = decodeTexBuffer(texBuf);
  assert.equal(decoded?.kind, 'image');
  assert.equal(decoded?.ext, '.png');
  assert.equal(decoded?.width, 2);
  assert.equal(decoded?.height, 2);
  assert.equal(decoded.buffer.readUInt32BE(16), 2);
  assert.equal(decoded.buffer.readUInt32BE(20), 2);

  // 3) Synthetic PKGV0001 wrapping the .tex entry and caching output
  const entryName = Buffer.from('materials/demo.tex', 'utf8');
  const pkgParts = [];
  const ver = Buffer.alloc(4 + 8 + 4);
  ver.write('PKGV0001', 4, 'ascii');
  ver.writeUInt32LE(8, 0);
  ver.writeUInt32LE(1, 12);
  pkgParts.push(ver);
  const eHdr = Buffer.alloc(4 + entryName.length + 8);
  eHdr.writeUInt32LE(entryName.length, 0);
  entryName.copy(eHdr, 4);
  eHdr.writeUInt32LE(0, 4 + entryName.length);
  eHdr.writeUInt32LE(texBuf.length, 8 + entryName.length);
  pkgParts.push(eHdr);
  pkgParts.push(texBuf);
  const pkgBuf = Buffer.concat(pkgParts);

  const pkg = parsePkg(pkgBuf);
  assert.ok(pkg);
  assert.ok(pkg.read('materials/demo.tex').equals(texBuf));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-we-pkg-'));
  try {
    const pkgFile = path.join(tmpDir, 'scene.pkg');
    const cacheDir = path.join(tmpDir, 'cache');
    fs.writeFileSync(pkgFile, pkgBuf);
    const out = extractSceneMedia(pkgFile, '999999', cacheDir);
    assert.equal(out?.kind, 'image');
    assert.ok(fs.existsSync(out.filePath));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4) Optional real workshop scene check if installed on host
  const realPkg = 'F:\\SteamLibrary\\steamapps\\workshop\\content\\431960\\3435130241\\scene.pkg';
  if (fs.existsSync(realPkg)) {
    const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-we-real-'));
    try {
      const realOut = extractSceneMedia(realPkg, '3435130241', tmpCache);
      assert.equal(realOut?.kind, 'image');
      assert.ok(fs.existsSync(realOut.filePath));
      const head = fs.readFileSync(realOut.filePath).subarray(0, 24);
      assert.equal(head.readUInt32BE(16), 3840);
      assert.equal(head.readUInt32BE(20), 2160);
    } finally {
      fs.rmSync(tmpCache, { recursive: true, force: true });
    }
  }
});

test('HistoryStack records distinct edits, coalesces rapid sliders, and supports undo/redo', () => {
  const { HistoryStack } = require('../src/history.cjs');
  const h = new HistoryStack(10, 800);
  let cur = { positionX: 50, positionY: 50, zoom: 1, wall: 'Couture.png' };

  // No-op does not push
  assert.equal(h.record(cur, { ...cur }), false);
  assert.equal(h.canUndo, false);

  // Coalesced zoom burst collapses into 1 step
  const s1 = { ...cur, zoom: 1.08 };
  assert.equal(h.record(cur, s1, 'update:zoom'), true);
  cur = s1;
  const s2 = { ...cur, zoom: 1.24 };
  assert.equal(h.record(cur, s2, 'update:zoom'), true);
  cur = s2;
  assert.equal(h.undoStack.length, 1);

  // Discrete drag step pushes second entry
  const s3 = { ...cur, positionX: 72, positionY: 36 };
  assert.equal(h.record(cur, s3), true);
  cur = s3;
  assert.equal(h.undoStack.length, 2);

  // Ctrl+Z undoes drag first
  const u1 = h.undo(s => { cur = s; });
  assert.equal(u1.ok, true);
  assert.equal(cur.positionX, 50);
  assert.equal(cur.zoom, 1.24);
  assert.equal(h.canRedo, true);

  // Ctrl+Z again undoes whole zoom burst
  const u2 = h.undo(s => { cur = s; });
  assert.equal(u2.ok, true);
  assert.equal(cur.zoom, 1);
  assert.equal(h.canUndo, false);

  // Ctrl+Y redoes
  const r1 = h.redo(s => { cur = s; });
  assert.equal(r1.ok, true);
  assert.equal(cur.zoom, 1.24);

  // New edit clears redo stack
  h.record(cur, { ...cur, wall: 'Character-Atlas.png' });
  assert.equal(h.canRedo, false);
});

test('grok-local-telemetry reads quota, today usage, recent step, and merges sources cleanly', () => {
  const {
    decodeBase32Key,
    mergeQuotaReadings,
    readGrokClientQuota,
    readLocalStepState,
    readTodayUsageStats,
  } = require('../src/grok-local-telemetry.cjs');

  function encodeBase32(str) {
    const alpha = 'abcdefghijklmnopqrstuvwxyz234567';
    let bits = 0;
    let val = 0;
    let out = '';
    for (const byte of Buffer.from(str, 'utf8')) {
      val = (val << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        bits -= 5;
        out += alpha[(val >> bits) & 31];
      }
    }
    if (bits > 0) out += alpha[(val << (5 - bits)) & 31];
    return out;
  }

  const keyName = 'sand.client.slice.client-meta.account-slot';
  assert.equal(decodeBase32Key(encodeBase32(keyName) + '.blob'), keyName);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-telemetry-'));
  try {
    const account = 'grok|user_TEST';
    const prefix = `sand.client.slice.account.${encodeURIComponent(account)}.`;
    const writeBlob = (sliceKey, obj) => {
      fs.writeFileSync(path.join(tmpDir, encodeBase32(sliceKey) + '.blob'), JSON.stringify({ schemaVersion: 1, value: obj }));
    };

    const nowMs = new Date(2026, 11, 2, 11, 0, 0).getTime();
    const todayTs1 = new Date(2026, 11, 2, 9, 15, 0).getTime();
    const todayTs2 = new Date(2026, 11, 2, 9, 16, 0).getTime();
    const yesterdayTs = new Date(2026, 11, 1, 22, 0, 0).getTime();

    writeBlob(keyName, account);
    writeBlob(`${prefix}weekly-usage.cache`, {
      kind: 'present',
      reading: {
        readAtMs: nowMs - 5000,
        usage: { percentUsed: 6.5872, unifiedPlanName: 'Premium', grokPlanLabel: 'Grok Bot Plan' },
      },
    });
    writeBlob(`${prefix}selection.last-agent`, { agentId: 'bot-1' });
    writeBlob(`${prefix}roster.last-roster`, {
      rows: [
        {
          id: 'bot-1',
          name: 'AGENT_PROJECT',
          updatedAt: todayTs2,
          awaitingUserResponse: false,
          lastEntry: { kind: 'text', text: '**完成** 第一阶段验收' },
        },
      ],
    });
    writeBlob(`${prefix}transcript.replicas.bot-1`, {
      entries: [
        { kind: 'message', role: 'user', content: '昨天的问题', timestampMs: yesterdayTs },
        { kind: 'message', role: 'user', content: '今天第一问', timestampMs: todayTs1 },
        { kind: 'user-attachment', timestampMs: todayTs1 },
        { kind: 'send-message', message: { type: 'text', content: '今天第一答' }, timestampMs: todayTs2 },
      ],
    });

    const { estimateTokens } = require('../src/grok-local-telemetry.cjs');
    assert.ok(estimateTokens('你好世界 hello') > 0);

    const quota = readGrokClientQuota(tmpDir);
    assert.equal(quota?.remaining, 93.4);
    assert.equal(quota?.used, 6.6);
    assert.equal(quota?.planLabel, 'Premium');
    assert.equal(quota?.source, 'grok-client');

    const usage = readTodayUsageStats(tmpDir, nowMs);
    assert.equal(usage?.totalMessages, 2);
    assert.equal(usage?.userMessages, 1);
    assert.equal(usage?.assistantMessages, 1);
    assert.equal(usage?.activeSessions, 1);
    assert.ok(usage?.estimatedTokens > 0);

    const step = readLocalStepState(tmpDir);
    assert.equal(step?.agentName, 'AGENT_PROJECT');
    assert.equal(step?.headline, '最近完成');
    assert.ok(step?.detail.includes('第一阶段验收'));

    // Prefer native 0.1% grok-client reading over integer web scrape within 90s
    const merged = mergeQuotaReadings({ remaining: 94, used: 6, sampledAt: nowMs - 2000, source: 'web-dashboard' }, quota);
    assert.equal(merged?.remaining, 93.4);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


test('discovery uses a running host custom debug port after stale defaults', async () => {
  const http = require('node:http');
  const { Skin } = require('../src/skin.cjs');
  const server = http.createServer((req,res) => { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify([{type:'page', title:'Grok Bot'}])); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const skin = new Skin(1, assetsDir, () => ({}), () => {});
    skin.readDevToolsPort = () => null;
    skin.processProbeAt = Date.now();
    skin.processPorts = [server.address().port];
    const result = await skin.discoverTargets();
    assert.equal(result.port, server.address().port);
    assert.equal(result.targets[0].title, 'Grok Bot');
  } finally { await new Promise(resolve => server.close(resolve)); }
});
