import { useEffect, useRef, useState } from 'react';
import { VideoOff } from 'lucide-react';
import type { RecordingSegment } from '@/lib/recordings';

type Props = {
  segment: RecordingSegment;
  cursorMs: number;
  seekRevision: number;
  playing: boolean;
  speed: number;
  isSyncMaster: boolean;
  sync: boolean;
  onTimeUpdate: (timeMs: number) => void;
  onEnded: (timeMs: number) => void;
};

export function RecordedVideo({
  segment,
  cursorMs,
  seekRevision,
  playing,
  speed,
  isSyncMaster,
  sync,
  onTimeUpdate,
  onEnded,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const startMs = Date.parse(segment.start);
  const endMs = Date.parse(segment.end);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setError('');
    video.src = segment.url;
    video.load();
    const onMetadata = () => {
      const offset = Math.max(0, Math.min((endMs - startMs) / 1000, (cursorMs - startMs) / 1000));
      try { video.currentTime = offset; } catch { /* The browser may still be seeking. */ }
      video.playbackRate = speed;
      if (playing) void video.play().catch(() => setError('Playback is blocked by the browser.'));
    };
    video.addEventListener('loadedmetadata', onMetadata);
    return () => {
      video.removeEventListener('loadedmetadata', onMetadata);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [segment.url]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || video.readyState < HTMLMediaElement.HAVE_METADATA) return;
    const target = Math.max(0, Math.min((endMs - startMs) / 1000, (cursorMs - startMs) / 1000));
    if (Math.abs(video.currentTime - target) > 0.75) {
      try { video.currentTime = target; } catch { /* A pending seek will retry on the next source update. */ }
    }
  }, [seekRevision, startMs, endMs]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = speed;
    if (playing) void video.play().catch(() => setError('Playback is blocked by the browser.'));
    else video.pause();
  }, [playing, speed]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || isSyncMaster || !sync || video.readyState < HTMLMediaElement.HAVE_METADATA) return;
    const target = Math.max(0, Math.min((endMs - startMs) / 1000, (cursorMs - startMs) / 1000));
    if (Math.abs(video.currentTime - target) > 1) {
      try { video.currentTime = target; } catch { /* Keep playing the closest available frame. */ }
    }
  }, [cursorMs, sync, isSyncMaster, startMs, endMs]);

  return <>
    <video
      ref={videoRef}
      className="playback-video"
      autoPlay={playing}
      muted
      playsInline
      preload="auto"
      crossOrigin="anonymous"
      onTimeUpdate={event => {
        if (isSyncMaster) onTimeUpdate(startMs + event.currentTarget.currentTime * 1000);
      }}
      onEnded={() => onEnded(endMs)}
      onError={() => setError('The branch archive video could not be loaded. Check Tailscale access and its file-range/CORS settings.')}
    />
    {error && <div className="playback-video-error"><VideoOff size={18}/><strong>PLAYBACK ERROR</strong><span>{error}</span></div>}
  </>;
}
