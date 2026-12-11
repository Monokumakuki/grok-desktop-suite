const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const BUILTIN_WALLPAPERS = [
  { id: 'Obsidian-Spectral.png', label: '曜石女武神 · 棱镜扫屏', tone: 'dark', builtin: true },
  { id: 'Character-Atlas.png', label: '浅底角色图鉴', tone: 'light', builtin: true },
  { id: 'Character-Atlas-Side.png', label: '浅底图鉴 · 侧向版', tone: 'light', builtin: true },
  { id: 'Couture.png', label: '深色时装海报', tone: 'dark', builtin: true },
 
];

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const PRESET_KEYS = [
  'fit',
  'positionX',
  'positionY',
  'zoom',
  'edgeInset',
  'blur',
  'wallpaperBlurPx',
  'wallpaperOpacity',
  'opacity',
  'sidebarOpacity',
  'sidebarTransparent',
  'messageStyle',
  'composerStyle',
  'scrim',
];

const MAX_IMPORT_BYTES = 32 * 1024 * 1024;
const dataUriCache = new Map();

function isValidWallpaperId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(?:png|jpe?g|webp)$/i.test(id);
}

function defaultPresetFor(tone = 'dark', source = 'local') {
  const fit = source === 'wallpaper-engine' ? 'cover' : 'contain';
  return tone === 'light'
    ? {
        fit,
        positionX: 50,
        positionY: 50,
        zoom: 1,
        edgeInset: 0,
        blur: 14,
        wallpaperBlurPx: 0,
        wallpaperOpacity: 100,
        opacity: 58,
        sidebarOpacity: 0,
        sidebarTransparent: true,
        messageStyle: 'dark-tint',
        composerStyle: 'liquid',
        scrim: 34,
      }
    : {
        fit,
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
        scrim: 24,
      };
}

function listWallpapers(assetsDir, userWallDir, favorites = []) {
  const favSet = new Set(Array.isArray(favorites) ? favorites : []);
  const items = [];
  const builtinDir = path.join(assetsDir, 'wallpapers');
  for (const item of BUILTIN_WALLPAPERS) {
    const filePath = path.join(builtinDir, item.id);
    if (fs.existsSync(filePath)) {
      items.push({ ...item, favorite: favSet.has(item.id) });
    }
  }
  if (userWallDir && fs.existsSync(userWallDir)) {
    const entries = fs.readdirSync(userWallDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!isValidWallpaperId(entry.name)) continue;
      if (items.some(existing => existing.id === entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!MIME_BY_EXT[ext]) continue;
      const label = entry.name.replace(/\.[^.]+$/, '').replace(/-\d{10,}$/, '');
      items.push({ id: entry.name, label: label || entry.name, tone: 'dark', builtin: false, favorite: favSet.has(entry.name) });
    }
  }
  return items;
}

function resolveWallpaperPath(id, assetsDir, userWallDir) {
  if (!isValidWallpaperId(id)) return null;
  const builtin = BUILTIN_WALLPAPERS.find(item => item.id === id);
  if (builtin) {
    const target = path.join(assetsDir, 'wallpapers', builtin.id);
    return fs.existsSync(target) ? target : null;
  }
  if (!userWallDir) return null;
  const target = path.resolve(userWallDir, id);
  const base = path.resolve(userWallDir);
  if (!target.startsWith(base + path.sep)) return null;
  return fs.existsSync(target) ? target : null;
}

function readWallpaperDataUri(id, assetsDir, userWallDir) {
  const filePath = resolveWallpaperPath(id, assetsDir, userWallDir);
  if (!filePath) return null;
  const stat = fs.statSync(filePath);
  const cacheKey = `${filePath}|${stat.mtimeMs}|${stat.size}`;
  if (dataUriCache.has(cacheKey)) return dataUriCache.get(cacheKey);
  const buf = fs.readFileSync(filePath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_BY_EXT[ext] || 'image/png';
  const entry = { sha256, mime, dataUri: `data:${mime};base64,${buf.toString('base64')}`, filePath };
  // Keep at most two images; evict stale revisions of the same file as well.
  for (const key of dataUriCache.keys()) if (key.startsWith(filePath + '|')) dataUriCache.delete(key);
  while (dataUriCache.size >= 2) dataUriCache.delete(dataUriCache.keys().next().value);
  dataUriCache.set(cacheKey, entry);
  return entry;
}

function sanitizeImportName(sourcePath) {
  const ext = path.extname(sourcePath).toLowerCase();
  if (!MIME_BY_EXT[ext]) throw new Error('仅支持 PNG、JPEG 或 WebP 图片');
  const rawBase = path.basename(sourcePath, ext).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  const stem = (rawBase || 'custom-wall').slice(0, 48);
  const unique = `${stem}-${Date.now()}${ext}`;
  return unique;
}

function importWallpaper(sourcePath, userWallDir) {
  if (!sourcePath || !fs.existsSync(sourcePath)) throw new Error('找不到所选图片文件');
  const stat = fs.statSync(sourcePath);
  if (!stat.isFile()) throw new Error('所选路径不是有效文件');
  if (stat.size <= 0 || stat.size > MAX_IMPORT_BYTES) throw new Error('图片大小需在 32MB 以内');
  const fileName = sanitizeImportName(sourcePath);
  fs.mkdirSync(userWallDir, { recursive: true });
  const dest = path.join(userWallDir, fileName);
  fs.copyFileSync(sourcePath, dest);
  return fileName;
}

function removeWallpaper(id, userWallDir) {
  if (!isValidWallpaperId(id)) return false;
  if (BUILTIN_WALLPAPERS.some(item => item.id === id)) return false;
  if (!userWallDir) return false;
  const target = path.resolve(userWallDir, id);
  const base = path.resolve(userWallDir);
  if (!target.startsWith(base + path.sep)) return false;
  if (!fs.existsSync(target)) return false;
  fs.unlinkSync(target);
  return true;
}

function pickPreset(settings) {
  const out = {};
  for (const key of PRESET_KEYS) {
    if (settings[key] !== undefined) out[key] = settings[key];
  }
  return out;
}

function nextWallpaperId(items, currentId) {
  if (!items.length) return currentId;
  const idx = items.findIndex(item => item.id === currentId);
  return items[(idx + 1) % items.length].id;
}

module.exports = {
  BUILTIN_WALLPAPERS,
  PRESET_KEYS,
  defaultPresetFor,
  importWallpaper,
  isValidWallpaperId,
  listWallpapers,
  nextWallpaperId,
  pickPreset,
  readWallpaperDataUri,
  removeWallpaper,
  resolveWallpaperPath,
};
