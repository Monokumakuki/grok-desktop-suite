const { createHash } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { Transform, Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const repo = 'Monokumakuki/grok-desktop-suite';

function newer(candidate, current) {
  const left = candidate.split('.').map(Number);
  const right = current.split('.').map(Number);
  const index = left.findIndex((value, i) => value !== right[i]);
  return index !== -1 && left[index] > right[index];
}

async function checkUpdate(current) {
  const base = 'https://github.com/' + repo + '/releases';
  const response = await fetch(base + '/latest', { redirect: 'manual', signal: AbortSignal.timeout(12000) });
  const location = response.headers.get('location');
  await response.body?.cancel();
  if (response.status !== 302 || !location) throw new Error('GitHub HTTP ' + response.status);
  const target = new URL(location, base);
  const prefix = '/' + repo + '/releases/tag/v';
  if (target.origin !== 'https://github.com' || !target.pathname.startsWith(prefix)) throw new Error('更新地址无效');
  const version = target.pathname.slice(prefix.length);
  if (!/^\d+\.\d+\.\d+$/.test(version) || !newer(version, current)) return null;
  const name = 'Grok-Desktop-Suite-' + version + '-win-x64.exe';
  const directory = base + '/download/v' + version + '/';
  return { version, url: directory + name, checksumUrl: directory + 'SHA256SUMS.txt', name };
}

async function downloadUpdate(update) {
  const checksum = await fetch(update.checksumUrl, { signal: AbortSignal.timeout(12000) });
  if (!checksum.ok) throw new Error('无法读取安装包校验文件');
  const manifest = await checksum.text();
  const entry = manifest.split(/\r?\n/).map(line => line.trim().split(/\s+/))
    .find(([hash, name]) => name === update.name && /^[a-f0-9]{64}$/i.test(hash));
  if (!entry) throw new Error('该版本缺少安装包的 SHA-256');
  const directory = await mkdtemp(path.join(tmpdir(), 'grok-suite-update-'));
  const file = path.join(directory, update.name);
  try {
    const response = await fetch(update.url, { signal: AbortSignal.timeout(600000) });
    if (!response.ok || !response.body) throw new Error('下载失败，HTTP ' + response.status);
    const hash = createHash('sha256');
    let size = 0;
    await pipeline(Readable.fromWeb(response.body), new Transform({
      transform(chunk, _, done) {
        size += chunk.length;
        if (size > 512 * 1024 * 1024) return done(new Error('安装包大小不匹配'));
        hash.update(chunk);
        done(null, chunk);
      },
    }), createWriteStream(file, { flags: 'wx' }));
    if (hash.digest('hex') !== entry[0].toLowerCase()) throw new Error('安装包校验失败');
    return file;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { checkUpdate, downloadUpdate };
