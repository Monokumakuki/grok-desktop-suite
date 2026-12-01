const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');
const { extractSceneMedia } = require('./we-scene-extractor.cjs');

const execFileAsync = promisify(execFile);

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
const SMALL_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;
const mediaCache = new Map();

async function findSteamPath() {
  const candidates = [];
  try {
    const { stdout } = await execFileAsync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
      { windowsHide: true, timeout: 2500 }
    );
    const match = stdout.match(/SteamPath\s+REG_SZ\s+([^\r\n]+)/i);
    if (match) candidates.push(match[1].trim());
  } catch {}
  candidates.push(
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
    'D:\\Steam',
    'E:\\Steam',
    'F:\\Steam',
    'G:\\Steam'
  );
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'steamapps', 'libraryfolders.vdf'))) {
      return path.normalize(dir);
    }
  }
  return null;
}

function parseLibraryFolders(vdfText) {
  const libs = [];
  const matches = vdfText.matchAll(/"path"\s+"([^"]+)"/g);
  for (const m of matches) {
    const clean = m[1].replace(/\\\\/g, '\\');
    if (clean && !libs.includes(clean)) libs.push(clean);
  }
  return libs;
}

async function locateWallpaperEngine() {
  const steamPath = await findSteamPath();
  const libraries = [];
  if (steamPath) {
    libraries.push(steamPath);
    try {
      const vdf = fs.readFileSync(path.join(steamPath, 'steamapps', 'libraryfolders.vdf'), 'utf8');
      for (const lib of parseLibraryFolders(vdf)) {
        if (!libraries.some(x => x.toLowerCase() === lib.toLowerCase())) libraries.push(lib);
      }
    } catch {}
  }
  for (const drive of ['C:', 'D:', 'E:', 'F:', 'G:', 'H:']) {
    for (const suffix of ['Steam', 'SteamLibrary']) {
      const candidate = path.join(drive + '\\', suffix);
      if (fs.existsSync(candidate) && !libraries.some(x => x.toLowerCase() === candidate.toLowerCase())) {
        libraries.push(candidate);
      }
    }
  }

  let installDir = null;
  let workshopDir = null;
  for (const lib of libraries) {
    const weDir = path.join(lib, 'steamapps', 'common', 'wallpaper_engine');
    const wsDir = path.join(lib, 'steamapps', 'workshop', 'content', '431960');
    if (!installDir && fs.existsSync(path.join(weDir, 'config.json'))) installDir = weDir;
    if (!workshopDir && fs.existsSync(wsDir)) workshopDir = wsDir;
  }

  return { installDir, workshopDir };
}

function findSelectedWallpaperEntry(configObj) {
  if (!configObj || typeof configObj !== 'object') return null;
  const userName = (process.env.USERNAME || '').toLowerCase();
  const entries = Object.entries(configObj);
  // Prefer matching OS username profile, otherwise any profile with wallpaperconfig.selectedwallpapers
  entries.sort(([a], [b]) => {
    const aMatch = a.toLowerCase() === userName ? 0 : 1;
    const bMatch = b.toLowerCase() === userName ? 0 : 1;
    return aMatch - bMatch;
  });
  for (const [profileKey, profile] of entries) {
    const selected = profile?.general?.wallpaperconfig?.selectedwallpapers;
    if (!selected || typeof selected !== 'object') continue;
    const monitorKeys = Object.keys(selected).sort();
    for (const mKey of monitorKeys) {
      const file = selected[mKey]?.file;
      if (typeof file === 'string' && file.trim()) {
        return { profileKey, monitor: mKey, file: path.normalize(file) };
      }
    }
  }
  return null;
}

function resolveProjectMedia(folderPath, options = {}) {
  const { extractScene = false } = options;
  const projPath = path.join(folderPath, 'project.json');
  if (!fs.existsSync(projPath)) return null;
  let proj;
  try {
    proj = JSON.parse(fs.readFileSync(projPath, 'utf8'));
  } catch {
    return null;
  }
  const type = String(proj.type || '').toLowerCase();
  const title = String(proj.title || path.basename(folderPath)).trim();
  const relFile = typeof proj.file === 'string' ? proj.file : '';
  const mainFile = relFile ? path.resolve(folderPath, relFile) : '';
  const previewRel = typeof proj.preview === 'string' ? proj.preview : '';
  const previewCandidates = [
    previewRel ? path.resolve(folderPath, previewRel) : '',
    path.join(folderPath, 'preview.gif'),
    path.join(folderPath, 'preview.jpg'),
    path.join(folderPath, 'preview.png'),
  ].filter(Boolean);
  const previewFile = previewCandidates.find(f => fs.existsSync(f) && fs.statSync(f).isFile()) || null;

  if (type === 'video' && mainFile && fs.existsSync(mainFile)) {
    const ext = path.extname(mainFile).toLowerCase();
    if (MIME_BY_EXT[ext]?.startsWith('video/')) {
      return {
        kind: 'video',
        weType: type,
        title,
        mediaPath: mainFile,
        previewPath: previewFile,
        folderPath,
      };
    }
  }

  if (mainFile && fs.existsSync(mainFile)) {
    const ext = path.extname(mainFile).toLowerCase();
    if (MIME_BY_EXT[ext]?.startsWith('image/')) {
      return {
        kind: 'image',
        weType: type || 'image',
        title,
        mediaPath: mainFile,
        previewPath: previewFile || mainFile,
        folderPath,
      };
    }
  }

  if (extractScene && type === 'scene') {
    const pkgPath = path.join(folderPath, 'scene.pkg');
    const extracted = extractSceneMedia(pkgPath, path.basename(folderPath));
    if (extracted && extracted.filePath && fs.existsSync(extracted.filePath)) {
      return {
        kind: extracted.kind,
        weType: 'scene',
        title,
        mediaPath: extracted.filePath,
        previewPath: previewFile || extracted.filePath,
        folderPath,
        isSceneExtracted: true,
      };
    }
  }

  if (previewFile) {
    return {
      kind: 'image',
      weType: type || 'scene',
      title,
      mediaPath: previewFile,
      previewPath: previewFile,
      folderPath,
      isPreviewFallback: true,
    };
  }
  return null;
}

async function getActiveWallpaperEngineItem(options = {}) {
  const { extractScene = false } = options;
  const { installDir, workshopDir } = await locateWallpaperEngine();
  if (!installDir) return { available: false, reason: 'not-installed' };
  const configPath = path.join(installDir, 'config.json');
  let config;
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    return { available: false, reason: 'config-unreadable', installDir, workshopDir };
  }
  const selected = findSelectedWallpaperEntry(config);
  if (!selected) return { available: false, reason: 'no-selection', installDir, workshopDir };

  const folderPath = path.dirname(selected.file);
  const resolved = resolveProjectMedia(folderPath, { extractScene });
  if (!resolved) {
    const ext = path.extname(selected.file).toLowerCase();
    if (fs.existsSync(selected.file) && MIME_BY_EXT[ext]) {
      return {
        available: true,
        installDir,
        workshopDir,
        configPath,
        id: `we-active:${path.basename(folderPath)}`,
        kind: MIME_BY_EXT[ext].startsWith('video/') ? 'video' : 'image',
        weType: 'file',
        title: path.basename(selected.file),
        mediaPath: selected.file,
        previewPath: selected.file,
      };
    }
    return { available: false, reason: 'unsupported-media', installDir, workshopDir, configPath };
  }
  return {
    available: true,
    installDir,
    workshopDir,
    configPath,
    id: `we:${path.basename(folderPath)}`,
    ...resolved,
  };
}

function listWorkshopWallpapers(workshopDir, limit = 60) {
  if (!workshopDir || !fs.existsSync(workshopDir)) return [];
  const items = [];
  for (const entry of fs.readdirSync(workshopDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folderPath = path.join(workshopDir, entry.name);
    const media = resolveProjectMedia(folderPath);
    if (!media) continue;
    items.push({
      id: `we:${entry.name}`,
      workshopId: entry.name,
      label: media.title,
      kind: media.kind,
      weType: media.weType,
      isPreviewFallback: Boolean(media.isPreviewFallback),
      mediaPath: media.mediaPath,
      previewPath: media.previewPath,
      tone: 'dark',
      source: 'wallpaper-engine',
    });
    if (items.length >= limit) break;
  }
  return items;
}

function readMediaPayload(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) return null;
  if (mime.startsWith('video/') && stat.size > MAX_VIDEO_BYTES) return null;
  const cacheKey = `${filePath}|${stat.mtimeMs}|${stat.size}`;
  if (mediaCache.has(cacheKey)) return mediaCache.get(cacheKey);
  const fileUrl = pathToFileURL(filePath).href;
  const isVideo = mime.startsWith('video/');
  const inlineSmall = !isVideo && stat.size <= SMALL_INLINE_IMAGE_BYTES;
  let sha256;
  let base64 = '';
  let dataUri = '';
  if (inlineSmall) {
    const buf = fs.readFileSync(filePath);
    sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    base64 = buf.toString('base64');
    dataUri = `data:${mime};base64,${base64}`;
  } else {
    sha256 = crypto.createHash('sha256').update(cacheKey).digest('hex');
  }
  const payload = {
    sha256,
    mime,
    kind: isVideo ? 'video' : 'image',
    size: stat.size,
    fileUrl,
    base64,
    dataUri,
    filePath,
  };
  if (mediaCache.size > 8) mediaCache.clear();
  mediaCache.set(cacheKey, payload);
  return payload;
}

module.exports = {
  findSelectedWallpaperEntry,
  getActiveWallpaperEngineItem,
  listWorkshopWallpapers,
  locateWallpaperEngine,
  parseLibraryFolders,
  readMediaPayload,
  resolveProjectMedia,
};
