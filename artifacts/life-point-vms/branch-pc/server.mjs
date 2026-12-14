import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const configPath = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), 'branch-archive.config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const archiveRoot = path.resolve(config.archiveRoot);
const exportRoot = path.join(archiveRoot, 'exports');
const listenHost = config.listenHost || '127.0.0.1';
const port = Number(config.port || 8787);
const publicBaseUrl = new URL(config.publicBaseUrl);
const cameras = new Map((config.cameras || []).map((camera) => [camera.streamKey, camera]));
const allowedOrigins = new Set(config.corsOrigins || []);
const signingKey = process.env[config.signingKeyEnv || 'LIFEPOINT_ARCHIVE_SIGNING_KEY'];
const basicUsername = process.env[config.basicUsernameEnv || 'LIFEPOINT_ARCHIVE_USERNAME'];
const basicPassword = process.env[config.basicPasswordEnv || 'LIFEPOINT_ARCHIVE_PASSWORD'];
const recorderProcesses = new Map();
const segmentProbeCache = new Map();
let stopping = false;
const SIGNED_URL_TTL_SECONDS = 2 * 60 * 60;
const SEGMENT_SECONDS = 15 * 60;
const MAX_CLIP_SECONDS = 8 * 60 * 60;
const ACTIVE_FILE_GRACE_MS = 20_000;
const archiveRetentionDays = Number(config.archiveRetentionDays ?? 14);

if (!publicBaseUrl.hostname || publicBaseUrl.protocol !== 'https:') {
  throw new Error('publicBaseUrl must be the HTTPS Tailscale URL used by the browser.');
}
if (config.requireBasicAuth && (!basicUsername || !basicPassword)) {
  throw new Error('Basic Auth is enabled but its Windows environment variables are not set.');
}
if (!signingKey || Buffer.byteLength(signingKey) < 32) {
  throw new Error('Set LIFEPOINT_ARCHIVE_SIGNING_KEY to a random value of at least 32 bytes.');
}
if (!Array.isArray(config.cameras) || config.cameras.length === 0) {
  throw new Error('Configure at least one go2rtc stream key in the cameras array.');
}
for (const camera of config.cameras) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(camera.streamKey)) {
    throw new Error(`Invalid stream key in branch config: ${camera.streamKey}`);
  }
}

function setCors(request, response) {
  const origin = request.headers.origin;
  if (!origin) return true;
  if (!allowedOrigins.has(origin)) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', Vary: 'Origin' });
    response.end('Origin is not allowed by this branch archive.');
    return false;
  }
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Vary', 'Origin');
  response.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range');
  response.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length, Content-Disposition');
  response.setHeader('Access-Control-Max-Age', '600');
  return true;
}

function authorized(request) {
  if (!config.requireBasicAuth) return true;
  const header = request.headers.authorization || '';
  const encoded = header.startsWith('Basic ') ? header.slice(6) : '';
  let supplied;
  try { supplied = Buffer.from(encoded, 'base64').toString('utf8'); } catch { return false; }
  const expected = `${basicUsername}:${basicPassword}`;
  const left = Buffer.from(supplied);
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function requireApiAccess(request, response) {
  if (authorized(request)) return true;
  response.writeHead(401, {
    'Content-Type': 'application/json; charset=utf-8',
    'WWW-Authenticate': 'Basic realm="Life Point branch archive", charset="UTF-8"',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify({ error: 'Branch archive authentication required.' }));
  return false;
}

function safeKey(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function localDateAndTime(date, time) {
  return new Date(`${date}T${time}:00`);
}

function formatLocalDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function signedToken(routePath, expires, download = false) {
  return crypto.createHmac('sha256', signingKey)
    .update(`${routePath}\n${expires}\n${download ? '1' : '0'}`)
    .digest('base64url');
}

function signUrl(routePath, download = false) {
  const expires = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS;
  const url = new URL(routePath, publicBaseUrl);
  url.searchParams.set('expires', String(expires));
  if (download) url.searchParams.set('download', '1');
  url.searchParams.set('sig', signedToken(url.pathname, expires, download));
  return url.toString();
}

function verifySignedUrl(url) {
  const expires = Number(url.searchParams.get('expires'));
  const signature = url.searchParams.get('sig') || '';
  const download = url.searchParams.get('download') === '1';
  if (!Number.isSafeInteger(expires) || expires < Math.floor(Date.now() / 1000) || expires > Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS + 5) return false;
  const expected = Buffer.from(signedToken(url.pathname, expires, download));
  const supplied = Buffer.from(signature);
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}

function cameraDirectory(cameraKey) {
  return path.join(archiveRoot, cameraKey);
}

async function probeDuration(file, stat) {
  const cacheKey = `${file}:${stat.size}:${stat.mtimeMs}`;
  if (segmentProbeCache.has(cacheKey)) return segmentProbeCache.get(cacheKey);
  const duration = await new Promise((resolve) => {
    const child = spawn(config.ffprobePath || 'ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      file,
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.once('error', () => resolve(null));
    child.once('exit', (code) => {
      const seconds = code === 0 ? Number.parseFloat(output.trim()) : Number.NaN;
      resolve(Number.isFinite(seconds) && seconds > 0 ? seconds : null);
    });
  });
  if (segmentProbeCache.size > 10_000) segmentProbeCache.clear();
  segmentProbeCache.set(cacheKey, duration);
  return duration;
}

async function listSegments(cameraKey, date) {
  if (!safeKey(cameraKey) || !cameras.has(cameraKey)) throw Object.assign(new Error('Unknown camera stream key.'), { statusCode: 404 });
  if (!validDate(date)) throw Object.assign(new Error('The date must use YYYY-MM-DD format.'), { statusCode: 400 });
  const directory = path.join(cameraDirectory(cameraKey), date);
  let entries;
  try { entries = await fsp.readdir(directory, { withFileTypes: true }); }
  catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const rows = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^\d{2}-\d{2}\.mp4$/i.test(entry.name)) continue;
    const file = path.join(directory, entry.name);
    const stat = await fsp.stat(file);
    if (Date.now() - stat.mtimeMs < ACTIVE_FILE_GRACE_MS || stat.size === 0) continue;
    const durationSeconds = await probeDuration(file, stat);
    if (!durationSeconds) continue;
    const hhmm = entry.name.slice(0, 5);
    const start = localDateAndTime(date, hhmm.replace('-', ':'));
    const end = new Date(start.getTime() + durationSeconds * 1000);
    const relativeRoute = `/archive/${encodeURIComponent(cameraKey)}/${date}/${encodeURIComponent(entry.name)}`;
    rows.push({
      start: start.toISOString(),
      end: end.toISOString(),
      url: signUrl(relativeRoute),
      filename: entry.name,
      durationSeconds,
      sizeBytes: stat.size,
    });
  }
  return rows.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

function safeArchivePath(routePath) {
  const parts = routePath.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  if (parts.length !== 4 || parts[0] !== 'archive' || !safeKey(parts[1]) || !validDate(parts[2]) || !/^\d{2}-\d{2}\.mp4$/i.test(parts[3])) return null;
  return path.resolve(archiveRoot, parts[1], parts[2], parts[3]);
}

function safeExportPath(routePath) {
  const parts = routePath.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  if (parts.length !== 2 || parts[0] !== 'exports' || !/^[A-Za-z0-9_-]{1,120}\.mp4$/i.test(parts[1])) return null;
  return path.resolve(exportRoot, parts[1]);
}

function isInside(root, file) {
  return file === root || file.startsWith(`${root}${path.sep}`);
}

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function sendFile(request, response, file, downloadName) {
  let stat;
  try { stat = await fsp.stat(file); }
  catch { return json(response, 404, { error: 'Recording file not found.' }); }
  if (!stat.isFile()) return json(response, 404, { error: 'Recording file not found.' });
  response.setHeader('Accept-Ranges', 'bytes');
  response.setHeader('Content-Type', 'video/mp4');
  response.setHeader('Cache-Control', 'private, no-store');
  if (downloadName) response.setHeader('Content-Disposition', `attachment; filename="${downloadName.replace(/["\\\r\n]/g, '_')}"`);
  const range = request.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      return response.end();
    }
    let start = match[1] ? Number(match[1]) : undefined;
    let end = match[2] ? Number(match[2]) : undefined;
    if (start === undefined && end !== undefined) {
      start = Math.max(0, stat.size - end);
      end = stat.size - 1;
    } else {
      start ??= 0;
      end ??= stat.size - 1;
    }
    if (start < 0 || end < start || start >= stat.size) {
      response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      return response.end();
    }
    end = Math.min(end, stat.size - 1);
    response.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Content-Length': String(end - start + 1),
    });
    if (request.method === 'HEAD') return response.end();
    fs.createReadStream(file, { start, end }).pipe(response);
    return;
  }
  response.writeHead(200, { 'Content-Length': String(stat.size) });
  if (request.method === 'HEAD') return response.end();
  fs.createReadStream(file).pipe(response);
}

function findDateRange(start, end) {
  const dates = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  while (cursor <= last && dates.length < 3) {
    dates.push(formatLocalDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

function escapeConcatPath(file) {
  return path.resolve(file).replace(/\\/g, '/').replace(/'/g, "'\\''");
}

async function createClip(cameraKey, start, end) {
  if (!safeKey(cameraKey) || !cameras.has(cameraKey)) throw Object.assign(new Error('Unknown camera stream key.'), { statusCode: 404 });
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) throw Object.assign(new Error('Clip start/end timestamps are invalid.'), { statusCode: 400 });
  if (endMs - startMs > MAX_CLIP_SECONDS * 1000) throw Object.assign(new Error('Clip exports are limited to eight hours.'), { statusCode: 413 });
  const from = new Date(startMs);
  const to = new Date(endMs);
  const dates = findDateRange(from, to);
  const segments = [];
  for (const date of dates) segments.push(...(await listSegments(cameraKey, date)));
  const overlaps = segments.filter((segment) => Date.parse(segment.start) < endMs && Date.parse(segment.end) > startMs);
  if (!overlaps.length || Date.parse(overlaps[0].start) > startMs || Date.parse(overlaps.at(-1).end) < endMs) {
    throw Object.assign(new Error('The selected clip range is not fully covered by completed archive segments.'), { statusCode: 409 });
  }
  for (let i = 1; i < overlaps.length; i++) {
    if (Date.parse(overlaps[i].start) - Date.parse(overlaps[i - 1].end) > 1500) {
      throw Object.assign(new Error('The selected clip range contains a recording gap.'), { statusCode: 409 });
    }
  }
  const sources = overlaps.map((segment) => {
    const file = safeArchivePath(new URL(segment.url).pathname);
    if (!file || !isInside(cameraDirectory(cameraKey), file)) throw new Error('Archive path validation failed.');
    return file;
  });
  const id = crypto.randomUUID().replaceAll('-', '');
  await fsp.mkdir(exportRoot, { recursive: true });
  const listFile = path.join(exportRoot, `.${id}.ffconcat`);
  const outputFile = path.join(exportRoot, `${cameraKey}_${id}.mp4`);
  await fsp.writeFile(listFile, `ffconcat version 1.0\n${sources.map((file) => `file '${escapeConcatPath(file)}'`).join('\n')}\n`, 'utf8');
  const offsetSeconds = Math.max(0, (startMs - Date.parse(overlaps[0].start)) / 1000);
  const durationSeconds = (endMs - startMs) / 1000;
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'concat', '-safe', '0', '-i', listFile,
    '-ss', offsetSeconds.toFixed(3), '-t', durationSeconds.toFixed(3),
    '-map', '0:v:0', '-an',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', outputFile,
  ];
  await new Promise((resolve, reject) => {
    const child = spawn(config.ffmpegPath || 'ffmpeg', args, { windowsHide: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`FFmpeg clip export exited with code ${code}.`)));
  }).finally(() => fsp.rm(listFile, { force: true }).catch(() => undefined));
  const filename = `${cameraKey}_${from.toISOString().replace(/[:.]/g, '-')}_to_${to.toISOString().replace(/[:.]/g, '-')}.mp4`;
  return {
    url: signUrl(`/exports/${encodeURIComponent(path.basename(outputFile))}`, true),
    filename,
  };
}

async function handle(request, response) {
  if (!setCors(request, response)) return;
  if (request.method === 'OPTIONS') {
    response.writeHead(204);
    return response.end();
  }
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/health' && request.method === 'GET') {
      return json(response, 200, { ok: true, configuredCameras: cameras.size, storage: 'branch-local' });
    }
    if (url.pathname === '/api/recordings' && request.method === 'GET') {
      if (!requireApiAccess(request, response)) return;
      const camera = url.searchParams.get('camera') || '';
      const date = url.searchParams.get('date') || '';
      const segments = await listSegments(camera, date);
      return json(response, 200, { camera, date, segments });
    }
    if (url.pathname === '/api/clips' && request.method === 'GET') {
      if (!requireApiAccess(request, response)) return;
      const result = await createClip(
        url.searchParams.get('camera') || '',
        url.searchParams.get('start') || '',
        url.searchParams.get('end') || '',
      );
      return json(response, 200, result);
    }
    if ((url.pathname.startsWith('/archive/') || url.pathname.startsWith('/exports/')) && (request.method === 'GET' || request.method === 'HEAD')) {
      if (!verifySignedUrl(url)) return json(response, 403, { error: 'Signed recording URL is invalid or expired.' });
      const file = url.pathname.startsWith('/archive/') ? safeArchivePath(url.pathname) : safeExportPath(url.pathname);
      const root = url.pathname.startsWith('/archive/') ? archiveRoot : exportRoot;
      if (!file || !isInside(root, file)) return json(response, 404, { error: 'Recording file not found.' });
      const download = url.searchParams.get('download') === '1';
      const name = download ? path.basename(file) : undefined;
      return await sendFile(request, response, file, name);
    }
    return json(response, 404, { error: 'Branch archive route not found.' });
  } catch (error) {
    const status = Number(error?.statusCode) || 500;
    return json(response, status, { error: error instanceof Error ? error.message : 'Branch archive request failed.' });
  }
}

const server = http.createServer((request, response) => {
  void handle(request, response);
});
server.listen(port, listenHost, () => {
  console.log(`Life Point branch archive listening on ${listenHost}:${port}; only expose it through Tailscale Serve.`);
});

function startRecorder(camera) {
  const outputPattern = path.join(cameraDirectory(camera.streamKey), '%Y-%m-%d', '%H-%M.mp4');
  const source = `${String(config.go2rtcRtspBase || 'rtsp://127.0.0.1:8554').replace(/\/+$/, '')}/${encodeURIComponent(camera.streamKey)}`;
  const args = [
    '-hide_banner', '-loglevel', 'warning', '-rtsp_transport', 'tcp', '-i', source,
    '-map', '0:v:0', '-an', '-c:v', 'copy',
    '-f', 'segment', '-segment_time', String(SEGMENT_SECONDS),
    '-segment_atclocktime', '1', '-reset_timestamps', '1',
    '-strftime', '1', '-strftime_mkdir', '1',
    '-segment_format', 'mp4', '-segment_format_options', 'movflags=+faststart',
    outputPattern,
  ];
  const child = spawn(config.ffmpegPath || 'ffmpeg', args, { windowsHide: true, stdio: 'ignore' });
  recorderProcesses.set(camera.streamKey, child);
  child.once('exit', () => {
    if (recorderProcesses.get(camera.streamKey) !== child || stopping) return;
    recorderProcesses.delete(camera.streamKey);
    console.warn(`Recorder for ${camera.streamKey} exited; retrying in five seconds.`);
    setTimeout(() => startRecorder(camera), 5000).unref();
  });
  child.once('error', () => {
    if (recorderProcesses.get(camera.streamKey) === child) recorderProcesses.delete(camera.streamKey);
    console.warn(`Recorder for ${camera.streamKey} could not start; retrying in five seconds.`);
    if (!stopping) setTimeout(() => startRecorder(camera), 5000).unref();
  });
}

if (config.recordingEnabled !== false) {
  for (const camera of config.cameras) startRecorder(camera);
}

const cleanupTimer = setInterval(async () => {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  let entries;
  try { entries = await fsp.readdir(exportRoot, { withFileTypes: true }); }
  catch (error) { if (error?.code !== 'ENOENT') console.error('Export cleanup failed.'); return; }
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    const file = path.join(exportRoot, entry.name);
    const stat = await fsp.stat(file).catch(() => null);
    if (stat && stat.mtimeMs < cutoff) await fsp.rm(file, { force: true }).catch(() => undefined);
  }
}, 60 * 60 * 1000);
cleanupTimer.unref();

const archiveCleanupTimer = setInterval(async () => {
  if (!Number.isFinite(archiveRetentionDays) || archiveRetentionDays <= 0) return;
  const cutoff = Date.now() - archiveRetentionDays * 24 * 60 * 60 * 1000;
  for (const cameraKey of cameras.keys()) {
    const directory = cameraDirectory(cameraKey);
    let dates;
    try { dates = await fsp.readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error?.code !== 'ENOENT') console.warn(`Archive cleanup failed for ${cameraKey}.`); continue; }
    for (const entry of dates) {
      if (!entry.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(entry.name)) continue;
      const dateDirectory = path.join(directory, entry.name);
      let files;
      try { files = await fsp.readdir(dateDirectory, { withFileTypes: true }); }
      catch { continue; }
      for (const file of files) {
        if (!file.isFile() || !/^\d{2}-\d{2}\.mp4$/i.test(file.name)) continue;
        const fullPath = path.join(dateDirectory, file.name);
        const stat = await fsp.stat(fullPath).catch(() => null);
        if (stat && stat.mtimeMs < cutoff) await fsp.rm(fullPath, { force: true }).catch(() => undefined);
      }
      const remaining = await fsp.readdir(dateDirectory).catch(() => ['keep']);
      if (remaining.length === 0) await fsp.rmdir(dateDirectory).catch(() => undefined);
    }
  }
}, 6 * 60 * 60 * 1000);
archiveCleanupTimer.unref();

function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(cleanupTimer);
  clearInterval(archiveCleanupTimer);
  server.close();
  for (const child of recorderProcesses.values()) child.kill();
  recorderProcesses.clear();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
