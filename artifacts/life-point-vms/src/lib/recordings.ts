import type { Branch, Camera } from '@/lib/roster';

export type BranchCredentials = { username: string; password: string };
export type RecordingSegment = {
  start: string;
  end: string;
  url: string;
  filename: string;
  durationSeconds: number;
  sizeBytes?: number;
};

export type RecordingIndex = {
  camera: string;
  date: string;
  segments: RecordingSegment[];
};

function normaliseHost(value: string) {
  const host = value.trim().replace(/\/+$/, '');
  if (!host) throw new Error('This branch has no Tailscale host configured.');
  if (/^https?:\/\//i.test(host)) return new URL(host);
  return new URL(`https://${host}`);
}

export function getArchiveBaseUrl(branch: Branch) {
  const configured = branch.archive_url?.trim();
  if (configured) {
    const url = new URL(configured);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
      throw new Error('The branch archive must use HTTPS.');
    }
    return url;
  }
  return normaliseHost(branch.tailscale_domain || '');
}

export function getGo2rtcHttpBaseUrl(branch: Branch) {
  const url = normaliseHost(branch.tailscale_domain || '');
  url.protocol = 'https:';
  url.port = '1984';
  url.pathname = '/';
  url.search = '';
  url.hash = '';
  return url;
}

export function basicAuthorization(credentials?: BranchCredentials) {
  if (!credentials) return undefined;
  const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function buildHeaders(credentials?: BranchCredentials) {
  const authorization = basicAuthorization(credentials);
  return authorization ? { Authorization: authorization } : undefined;
}

function checkedMediaUrl(raw: unknown, base: URL, allowedPrefix: string) {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('The branch returned a recording without a file URL.');
  const url = new URL(raw, base);
  if (url.origin !== base.origin || url.protocol !== 'https:' && url.hostname !== 'localhost') {
    throw new Error('The branch returned a recording URL outside its secure archive host.');
  }
  if (!url.pathname.startsWith(allowedPrefix)) {
    throw new Error('The branch returned an unexpected recording path.');
  }
  return url.toString();
}

export async function fetchRecordingIndex(
  branch: Branch,
  camera: Camera,
  date: string,
  credentials?: BranchCredentials,
  signal?: AbortSignal,
): Promise<RecordingIndex> {
  if (!camera.stream_key) throw new Error('Set a go2rtc stream key for this camera first.');
  const base = getArchiveBaseUrl(branch);
  const url = new URL('/api/recordings', base);
  url.searchParams.set('camera', camera.stream_key);
  url.searchParams.set('date', date);
  const response = await fetch(url, { headers: buildHeaders(credentials), signal, credentials: 'omit' });
  if (response.status === 401 || response.status === 403) {
    throw new Error('Branch archive access was denied. Check the Tailscale ACL or enter its Basic Auth credentials.');
  }
  if (!response.ok) throw new Error(`Branch recording index returned HTTP ${response.status}.`);
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== 'object') throw new Error('The branch returned an invalid recording index.');
  const index = payload as { camera?: unknown; date?: unknown; segments?: unknown };
  if (!Array.isArray(index.segments)) throw new Error('The recording index must contain a segments array.');
  const segments = index.segments.map((item): RecordingSegment => {
    if (!item || typeof item !== 'object') throw new Error('The branch returned an invalid recording entry.');
    const entry = item as Record<string, unknown>;
    const start = typeof entry.start === 'string' ? entry.start : '';
    const end = typeof entry.end === 'string' ? entry.end : '';
    if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(end) <= Date.parse(start)) {
      throw new Error('A recording entry has invalid start/end timestamps.');
    }
    return {
      start,
      end,
      url: checkedMediaUrl(entry.url, base, '/archive/'),
      filename: typeof entry.filename === 'string' ? entry.filename : 'recording.mp4',
      durationSeconds: typeof entry.durationSeconds === 'number' ? entry.durationSeconds : Math.round((Date.parse(end) - Date.parse(start)) / 1000),
      sizeBytes: typeof entry.sizeBytes === 'number' ? entry.sizeBytes : undefined,
    };
  }).sort((left, right) => Date.parse(left.start) - Date.parse(right.start));
  return { camera: String(index.camera ?? camera.stream_key), date: String(index.date ?? date), segments };
}

export function toHikvisionTimestamp(value: number) {
  return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function randomStreamName() {
  return `lp_sd_${crypto.randomUUID().replaceAll('-', '')}`;
}

export async function createHikvisionPlaybackStream(
  branch: Branch,
  camera: Camera,
  startMs: number,
  endMs: number,
  cameraCredentials: { username: string; password: string },
) {
  if (camera.brand !== 'hikvision') throw new Error('SD-card fallback is only available for Hikvision cameras.');
  const ip = camera.camera_local_ip?.trim();
  if (!ip || !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
    throw new Error('Enter this Hikvision camera’s local IPv4 address in Devices first.');
  }
  if (endMs <= startMs) throw new Error('The SD-card playback end time must be after its start time.');
  const user = encodeURIComponent(cameraCredentials.username);
  const password = encodeURIComponent(cameraCredentials.password);
  const source = `rtsp://${user}:${password}@${ip}:554/Streaming/tracks/101?starttime=${toHikvisionTimestamp(startMs)}&endtime=${toHikvisionTimestamp(endMs)}`;
  const name = randomStreamName();
  const url = new URL('/api/streams', getGo2rtcHttpBaseUrl(branch));
  url.searchParams.set('src', source);
  url.searchParams.set('name', name);
  const response = await fetch(url, {
    method: 'PUT',
    credentials: 'omit',
  });
  if (!response.ok) {
    throw new Error(`go2rtc could not create the Hikvision playback stream (HTTP ${response.status}). Confirm the branch ACL, CORS origin, and camera credentials.`);
  }
  return { name, websocketHost: branch.tailscale_domain || '' };
}

export async function removeHikvisionPlaybackStream(branch: Branch, streamName: string) {
  const url = new URL('/api/streams', getGo2rtcHttpBaseUrl(branch));
  url.searchParams.set('src', streamName);
  const response = await fetch(url, { method: 'DELETE', credentials: 'omit' });
  if (!response.ok && response.status !== 404) {
    throw new Error(`go2rtc could not remove the temporary playback stream (HTTP ${response.status}).`);
  }
}

export async function requestClipExport(
  branch: Branch,
  camera: Camera,
  startMs: number,
  endMs: number,
  credentials?: BranchCredentials,
) {
  if (!camera.stream_key) throw new Error('Set a camera stream key before exporting a clip.');
  if (endMs <= startMs) throw new Error('Set a valid clip start and end on the timeline.');
  const url = new URL('/api/clips', getArchiveBaseUrl(branch));
  url.searchParams.set('camera', camera.stream_key);
  url.searchParams.set('start', new Date(startMs).toISOString());
  url.searchParams.set('end', new Date(endMs).toISOString());
  const response = await fetch(url, { headers: buildHeaders(credentials), credentials: 'omit' });
  if (response.status === 401 || response.status === 403) {
    throw new Error('Branch clip export access was denied. Check the Tailscale ACL or branch Basic Auth credentials.');
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(detail || `Branch clip export returned HTTP ${response.status}.`);
  }
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== 'object' || typeof (payload as { url?: unknown }).url !== 'string') {
    throw new Error('The branch did not return a signed clip download URL.');
  }
  const result = payload as { url: string; filename?: string };
  return {
    url: checkedMediaUrl(result.url, getArchiveBaseUrl(branch), '/exports/'),
    filename: result.filename || `${camera.code}-clip.mp4`,
  };
}

export function startBrowserDownload(url: string, filename: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}
