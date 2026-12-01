const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function encodePNG(rgba, w, h) {
  const stride = w * 4 + 1;
  const raw = Buffer.allocUnsafe(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 3 });
  const chunk = (type, data) => {
    const out = Buffer.allocUnsafe(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function lz4BlockDecompress(src, outSize) {
  const dst = Buffer.allocUnsafe(outSize);
  let i = 0;
  let o = 0;
  while (i < src.length) {
    const token = src[i++];
    let litLen = token >> 4;
    if (litLen === 15) {
      let b;
      do {
        b = src[i++];
        litLen += b;
      } while (b === 255);
    }
    if (litLen > 0) {
      src.copy(dst, o, i, i + litLen);
      i += litLen;
      o += litLen;
    }
    if (i >= src.length) break;
    const offset = src[i] | (src[i + 1] << 8);
    i += 2;
    if (offset <= 0) break;
    let matchLen = (token & 0x0f) + 4;
    if (matchLen === 19) {
      let b;
      do {
        b = src[i++];
        matchLen += b;
      } while (b === 255);
    }
    let mPos = o - offset;
    for (let k = 0; k < matchLen; k++) {
      dst[o++] = dst[mPos++];
    }
  }
  return dst.subarray(0, o);
}

function rgb565(c, out, idx) {
  const r = (c >> 11) & 31;
  const g = (c >> 5) & 63;
  const b = c & 31;
  out[idx] = (r << 3) | (r >> 2);
  out[idx + 1] = (g << 2) | (g >> 4);
  out[idx + 2] = (b << 3) | (b >> 2);
}

function decodeDXT5(src, w, h) {
  const rgba = Buffer.alloc(w * h * 4);
  const bw = Math.ceil(w / 4);
  const bh = Math.ceil(h / 4);
  let p = 0;
  const col = new Uint8Array(16);
  const alphas = new Uint8Array(8);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const a0 = src[p];
      const a1 = src[p + 1];
      alphas[0] = a0;
      alphas[1] = a1;
      if (a0 > a1) {
        for (let k = 1; k <= 6; k++) alphas[k + 1] = Math.round(((7 - k) * a0 + k * a1) / 7);
      } else {
        for (let k = 1; k <= 4; k++) alphas[k + 1] = Math.round(((5 - k) * a0 + k * a1) / 5);
        alphas[6] = 0;
        alphas[7] = 255;
      }
      const aBits =
        BigInt(src[p + 2]) |
        (BigInt(src[p + 3]) << 8n) |
        (BigInt(src[p + 4]) << 16n) |
        (BigInt(src[p + 5]) << 24n) |
        (BigInt(src[p + 6]) << 32n) |
        (BigInt(src[p + 7]) << 40n);
      p += 8;
      const c0 = src.readUInt16LE(p);
      const c1 = src.readUInt16LE(p + 2);
      const lut = src.readUInt32LE(p + 4);
      p += 8;
      rgb565(c0, col, 0);
      rgb565(c1, col, 4);
      col[8] = Math.round((2 * col[0] + col[4]) / 3);
      col[9] = Math.round((2 * col[1] + col[5]) / 3);
      col[10] = Math.round((2 * col[2] + col[6]) / 3);
      col[12] = Math.round((col[0] + 2 * col[4]) / 3);
      col[13] = Math.round((col[1] + 2 * col[5]) / 3);
      col[14] = Math.round((col[2] + 2 * col[6]) / 3);
      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          const pid = py * 4 + px;
          const ci = ((lut >> (pid * 2)) & 3) * 4;
          const ai = Number((aBits >> BigInt(pid * 3)) & 7n);
          if (x < w && y < h) {
            const dst = (y * w + x) * 4;
            rgba[dst] = col[ci];
            rgba[dst + 1] = col[ci + 1];
            rgba[dst + 2] = col[ci + 2];
            rgba[dst + 3] = alphas[ai];
          }
        }
      }
    }
  }
  return rgba;
}

function decodeDXT1(src, w, h) {
  const rgba = Buffer.alloc(w * h * 4);
  const bw = Math.ceil(w / 4);
  const bh = Math.ceil(h / 4);
  let p = 0;
  const col = new Uint8Array(16);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const c0 = src.readUInt16LE(p);
      const c1 = src.readUInt16LE(p + 2);
      const lut = src.readUInt32LE(p + 4);
      p += 8;
      rgb565(c0, col, 0);
      col[3] = 255;
      rgb565(c1, col, 4);
      col[7] = 255;
      if (c0 > c1) {
        col[8] = Math.round((2 * col[0] + col[4]) / 3);
        col[9] = Math.round((2 * col[1] + col[5]) / 3);
        col[10] = Math.round((2 * col[2] + col[6]) / 3);
        col[11] = 255;
        col[12] = Math.round((col[0] + 2 * col[4]) / 3);
        col[13] = Math.round((col[1] + 2 * col[5]) / 3);
        col[14] = Math.round((col[2] + 2 * col[6]) / 3);
        col[15] = 255;
      } else {
        col[8] = Math.round((col[0] + col[4]) / 2);
        col[9] = Math.round((col[1] + col[5]) / 2);
        col[10] = Math.round((col[2] + col[6]) / 2);
        col[11] = 255;
        col[12] = 0;
        col[13] = 0;
        col[14] = 0;
        col[15] = 0;
      }
      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          const pid = py * 4 + px;
          const ci = ((lut >> (pid * 2)) & 3) * 4;
          if (x < w && y < h) {
            const dst = (y * w + x) * 4;
            rgba[dst] = col[ci];
            rgba[dst + 1] = col[ci + 1];
            rgba[dst + 2] = col[ci + 2];
            rgba[dst + 3] = col[ci + 3];
          }
        }
      }
    }
  }
  return rgba;
}

function parsePkg(pkgBuf) {
  let o = 0;
  const readStr = () => {
    const len = pkgBuf.readInt32LE(o);
    o += 4;
    const s = pkgBuf.toString('utf8', o, o + len);
    o += len;
    return s;
  };
  const magic = readStr();
  if (!magic.startsWith('PKGV')) return null;
  const cnt = pkgBuf.readInt32LE(o);
  o += 4;
  const entries = new Map();
  for (let i = 0; i < cnt; i++) {
    const name = readStr();
    const off = pkgBuf.readInt32LE(o);
    const sz = pkgBuf.readInt32LE(o + 4);
    o += 8;
    entries.set(name, { name, off, sz });
  }
  const dataBase = o;
  return {
    entries,
    read(name) {
      const e = entries.get(name);
      return e ? pkgBuf.subarray(dataBase + e.off, dataBase + e.off + e.sz) : null;
    },
  };
}

function decodeTexBuffer(tb) {
  if (!tb || tb.length < 48) return null;
  let p = 0;
  const readZ = () => {
    const end = tb.indexOf(0, p);
    if (end < 0) return '';
    const s = tb.toString('utf8', p, end);
    p = end + 1;
    return s;
  };
  const texV = readZ();
  const texI = readZ();
  if (!texV.startsWith('TEXV') || !texI.startsWith('TEXI')) return null;
  const fmt = tb.readInt32LE(p);
  const iw = tb.readInt32LE(p + 16);
  const ih = tb.readInt32LE(p + 20);
  p += 28;
  const texB = readZ();
  if (!texB.startsWith('TEXB')) return null;
  let isMp4 = 0;
  p += 4; // imageCount
  if (texB === 'TEXB0003' || texB === 'TEXB0004') {
    p += 4; // freeImageFormat
  }
  if (texB === 'TEXB0004') {
    isMp4 = tb.readInt32LE(p);
    p += 4;
  }
  const mipCount = tb.readInt32LE(p);
  p += 4;
  if (mipCount <= 0 || p + 20 > tb.length) return null;
  const mw = tb.readInt32LE(p);
  const mh = tb.readInt32LE(p + 4);
  let lz4 = 0;
  let uncomp = 0;
  let sz = 0;
  if (texB === 'TEXB0001') {
    sz = tb.readInt32LE(p + 8);
    p += 12;
  } else {
    lz4 = tb.readInt32LE(p + 8);
    uncomp = tb.readInt32LE(p + 12);
    sz = tb.readInt32LE(p + 16);
    p += 20;
  }
  if (sz <= 0 || p + sz > tb.length) return null;
  const rawMip = tb.subarray(p, p + sz);
  const data = lz4 === 1 && uncomp > 0 && uncomp < 256 * 1024 * 1024 ? lz4BlockDecompress(rawMip, uncomp) : rawMip;

  // Check embedded container magics first (MP4 / PNG / JPEG / WebP)
  if (isMp4 === 1 || (data.length > 12 && data.toString('ascii', 4, 8) === 'ftyp')) {
    return { kind: 'video', ext: '.mp4', buffer: data, width: iw, height: ih };
  }
  if (data.length > 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
    return { kind: 'image', ext: '.png', buffer: data, width: iw, height: ih };
  }
  if (data.length > 4 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { kind: 'image', ext: '.jpg', buffer: data, width: iw, height: ih };
  }
  if (data.length > 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    return { kind: 'image', ext: '.webp', buffer: data, width: iw, height: ih };
  }

  // Raw / DXT texture formats
  let rgba = null;
  if (fmt === 0 && data.length >= mw * mh * 4) {
    rgba = data.subarray(0, mw * mh * 4);
  } else if ((fmt === 4 || fmt === 6) && data.length >= Math.ceil(mw / 4) * Math.ceil(mh / 4) * 16) {
    rgba = decodeDXT5(data, mw, mh);
  } else if (fmt === 7 && data.length >= Math.ceil(mw / 4) * Math.ceil(mh / 4) * 8) {
    rgba = decodeDXT1(data, mw, mh);
  }
  if (!rgba) return null;

  const outW = iw > 0 && iw <= mw ? iw : mw;
  const outH = ih > 0 && ih <= mh ? ih : mh;
  const cropped = Buffer.allocUnsafe(outW * outH * 4);
  for (let y = 0; y < outH; y++) {
    rgba.copy(cropped, y * outW * 4, y * mw * 4, y * mw * 4 + outW * 4);
  }
  return { kind: 'image', ext: '.png', buffer: encodePNG(cropped, outW, outH), width: outW, height: outH };
}

function getDefaultCacheDir() {
  const base = process.env.LOCALAPPDATA || process.env.APPDATA || '';
  return base ? path.join(base, 'GrokDesktopSuite', 'we-cache') : '';
}

function extractSceneMedia(pkgPath, workshopId, cacheDir = getDefaultCacheDir()) {
  if (!pkgPath || !fs.existsSync(pkgPath)) return null;
  const stat = fs.statSync(pkgPath);
  const tag = `${workshopId || path.basename(path.dirname(pkgPath))}-${Math.trunc(stat.mtimeMs)}`;
  if (cacheDir) {
    for (const ext of ['.mp4', '.png', '.jpg', '.webp']) {
      const hit = path.join(cacheDir, `${tag}${ext}`);
      if (fs.existsSync(hit)) {
        return { kind: ext === '.mp4' ? 'video' : 'image', filePath: hit };
      }
    }
  }

  let pkgBuf;
  try {
    pkgBuf = fs.readFileSync(pkgPath);
  } catch {
    return null;
  }
  const pkg = parsePkg(pkgBuf);
  if (!pkg) return null;

  // Pick main texture: inspect scene.json visible image layers or fallback to largest non-mask/non-particle .tex
  const candidates = [];
  const sceneRaw = pkg.read('scene.json');
  if (sceneRaw) {
    try {
      const scene = JSON.parse(sceneRaw.toString('utf8'));
      const objs = Array.isArray(scene.objects) ? scene.objects : [];
      for (const obj of objs) {
        if (!obj || obj.visible === false || !obj.image) continue;
        const matJson = pkg.read(obj.image);
        if (!matJson) continue;
        const mat = JSON.parse(matJson.toString('utf8'));
        const texName = mat?.passes?.[0]?.textures?.[0];
        if (texName) {
          const texPath = `materials/${texName}.tex`;
          if (pkg.entries.has(texPath) && !texPath.includes('mask') && !texPath.includes('particle')) {
            const entry = pkg.entries.get(texPath);
            candidates.push({ name: texPath, sz: entry.sz });
          }
        }
      }
    } catch {}
  }

  if (!candidates.length) {
    for (const entry of pkg.entries.values()) {
      if (entry.name.endsWith('.tex') && !entry.name.includes('mask') && !entry.name.includes('particle') && !entry.name.includes('normal')) {
        candidates.push(entry);
      }
    }
  }

  candidates.sort((a, b) => b.sz - a.sz);
  let fallback = null;
  for (const cand of candidates) {
    const tb = pkg.read(cand.name);
    const decoded = decodeTexBuffer(tb);
    if (!decoded) continue;
    if (decoded.width > 0 && decoded.height > 0 && Math.max(decoded.width, decoded.height) < 600) {
      if (!fallback) fallback = decoded;
      continue;
    }
    fallback = decoded;
    break;
  }
  if (fallback) {
    if (cacheDir) {
      fs.mkdirSync(cacheDir, { recursive: true });
      const outPath = path.join(cacheDir, `${tag}${fallback.ext}`);
      const tmp = `${outPath}.tmp`;
      fs.writeFileSync(tmp, fallback.buffer);
      fs.renameSync(tmp, outPath);
      return { kind: fallback.kind, filePath: outPath };
    }
    return fallback;
  }

  return null;
}

module.exports = {
  decodeTexBuffer,
  extractSceneMedia,
  lz4BlockDecompress,
  parsePkg,
};
