import { useEffect, useRef, useState } from 'react';
import type { Camera } from '@/lib/roster';
import { VideoOff } from 'lucide-react';

type Props = {
  camera: Camera;
  host?: string | null;
  source?: string;
  fallbackSource?: string;
  onStatus?: (status: string) => void;
  onSourceFallback?: () => void;
  onResolutionChange?: (resolution: { width: number; height: number } | null) => void;
  muted?: boolean;
  playing?: boolean;
  playbackRate?: number;
  startDelayMs?: number;
  onTimeUpdate?: (seconds: number) => void;
};
type SignalPacket = { type?: string; value?: string };
type VideoFrameCallbackApi = {
  requestVideoFrameCallback?: (callback: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

const MSE_CODECS =
  'avc1.640029,avc1.64002A,avc1.640033,hvc1.1.6.L153.B0,mp4a.40.2,mp4a.40.5,flac,opus';

export default function CameraStream({
  camera,
  host,
  source,
  fallbackSource,
  onStatus,
  onSourceFallback,
  onResolutionChange,
  muted = true,
  playing = true,
  playbackRate = 1,
  startDelayMs = 0,
  onTimeUpdate,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const onStatusRef = useRef(onStatus);
  const onSourceFallbackRef = useRef(onSourceFallback);
  const onResolutionChangeRef = useRef(onResolutionChange);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const initialStartDelayRef = useRef(startDelayMs);
  const [status, setStatus] = useState(
    !camera.online && !source
      ? 'disabled'
      : camera.stream_key && host
        ? 'connecting'
        : 'configuration',
  );

  onStatusRef.current = onStatus;
  onSourceFallbackRef.current = onSourceFallback;
  onResolutionChangeRef.current = onResolutionChange;
  onTimeUpdateRef.current = onTimeUpdate;

  useEffect(() => {
    const video = videoRef.current;
    if (status === 'live' && video && mediaStreamRef.current) {
      video.srcObject = mediaStreamRef.current;
      video.playbackRate = playbackRate;
      if (playing) void video.play().catch(() => undefined);
      else video.pause();
    }
  }, [status, playing, playbackRate]);

  useEffect(() => {
    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let initialStartTimer: ReturnType<typeof setTimeout> | undefined;
    let negotiationTimer: ReturnType<typeof setTimeout> | undefined;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    let mseDecodeTimer: ReturnType<typeof setTimeout> | undefined;
    let pc: RTCPeerConnection | null = null;
    let ws: WebSocket | null = null;
    let mseUrl: string | null = null;
    let mseSource: MediaSource | null = null;
    let mseBuffer: SourceBuffer | null = null;
    let mseVideoErrorHandler: (() => void) | null = null;
    let mseVideoDecodedHandler: (() => void) | null = null;
    let videoFrameCallbackId: number | undefined;
    let mseRequested = false;
    let usingWebRtcFallback = false;
    let fallbackAttempted = false;
    let videoDecoded = false;
    let connected = false;
    let reconnectAttempts = 0;
    const fragmentQueue: ArrayBuffer[] = [];
    const maxQueuedFragments = 6;
    const maxBufferedSeconds = 4;

    const updateStatus = (value: string) => {
      if (!active) return;
      setStatus(value);
      onStatusRef.current?.(value);
    };

    const reportVideoResolution = () => {
      const video = videoRef.current;
      if (!active || !video || video.videoWidth <= 0 || video.videoHeight <= 0) return;
      reconnectAttempts = 0;
      onResolutionChangeRef.current?.({ width: video.videoWidth, height: video.videoHeight });
    };

    const scheduleReconnect = () => {
      if (!active || reconnectTimer) return;
      const baseDelay = Math.min(30_000, 1_000 * 2 ** Math.min(reconnectAttempts, 5));
      reconnectAttempts += 1;
      const delay = Math.round(baseDelay * (0.5 + Math.random() * 0.5));
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined;
        void start();
      }, delay);
    };

    const restartSoon = () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined;
        void start();
      }, 0);
    };

    const hostName = host
      ?.replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '')
      .replace(/:1984$/, '');
    const primaryStreamKey = source?.trim() || camera.stream_key?.trim();
    const backupStreamKey = fallbackSource?.trim();
    let activeStreamKey: string = primaryStreamKey ?? '';

    if (!camera.online && !source) {
      updateStatus('disabled');
      return () => {
        active = false;
      };
    }

    if (!hostName || !primaryStreamKey) {
      updateStatus('configuration');
      return () => {
        active = false;
      };
    }

    const clearMedia = () => {
      pc?.close();
      pc = null;
      if (videoRef.current) {
        if (mseVideoErrorHandler) {
          videoRef.current.removeEventListener('error', mseVideoErrorHandler);
          mseVideoErrorHandler = null;
        }
        if (mseVideoDecodedHandler) {
          videoRef.current.removeEventListener('loadeddata', mseVideoDecodedHandler);
          videoRef.current.removeEventListener('playing', mseVideoDecodedHandler);
          mseVideoDecodedHandler = null;
        }
        videoRef.current.pause();
        videoRef.current.srcObject = null;
        videoRef.current.removeAttribute('src');
        videoRef.current.load();
      }
      mediaStreamRef.current = null;
      if (mseUrl) URL.revokeObjectURL(mseUrl);
      if (mseDecodeTimer) clearTimeout(mseDecodeTimer);
      mseDecodeTimer = undefined;
      if (videoFrameCallbackId !== undefined && videoRef.current) {
        const frameApi = videoRef.current as unknown as VideoFrameCallbackApi;
        frameApi.cancelVideoFrameCallback?.(videoFrameCallbackId);
      }
      videoFrameCallbackId = undefined;
      mseUrl = null;
      mseSource = null;
      mseBuffer = null;
      fragmentQueue.length = 0;
    };

    const switchToFallback = () => {
      if (
        !active ||
        fallbackAttempted ||
        !backupStreamKey ||
        backupStreamKey === primaryStreamKey
      ) {
        return false;
      }
      fallbackAttempted = true;
      onSourceFallbackRef.current?.();
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (negotiationTimer) clearTimeout(negotiationTimer);
      if (mseDecodeTimer) clearTimeout(mseDecodeTimer);
      clearMedia();
      activeStreamKey = backupStreamKey;
      const oldSocket = ws;
      ws = null;
      if (oldSocket) oldSocket.close();
      restartSoon();
      return true;
    };

    const switchToWebRtcFallback = () => {
      if (!active || muted || usingWebRtcFallback) return false;
      usingWebRtcFallback = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (negotiationTimer) clearTimeout(negotiationTimer);
      clearMedia();
      const oldSocket = ws;
      ws = null;
      if (oldSocket) oldSocket.close();
      restartSoon();
      return true;
    };

    const handleMseFailure = () => {
      if (switchToFallback()) return;
      if (switchToWebRtcFallback()) return;
      updateStatus('offline');
      ws?.close();
    };

    const markVideoDecoded = () => {
      const video = videoRef.current;
      if (
        !active ||
        videoDecoded ||
        !video ||
        video.videoWidth <= 0 ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
      ) {
        return;
      }
      videoDecoded = true;
      connected = true;
      reconnectAttempts = 0;
      reportVideoResolution();
      if (mseDecodeTimer) clearTimeout(mseDecodeTimer);
      mseDecodeTimer = undefined;
      if (negotiationTimer) clearTimeout(negotiationTimer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      updateStatus('live');
    };

    const maintainMseBuffer = () => {
      const video = videoRef.current;
      if (!video || !mseBuffer || mseBuffer.updating || mseBuffer.buffered.length === 0) return false;
      const lastRange = mseBuffer.buffered.length - 1;
      const liveEdge = mseBuffer.buffered.end(lastRange);
      if (liveEdge - video.currentTime > 1.25) {
        try {
          video.currentTime = Math.max(mseBuffer.buffered.start(lastRange), liveEdge - 0.35);
        } catch {
          // The browser may reject a seek while the current range is changing.
        }
      }
      const trimBefore = video.currentTime - maxBufferedSeconds;
      const bufferedStart = mseBuffer.buffered.start(0);
      if (trimBefore > bufferedStart) {
        try {
          mseBuffer.remove(bufferedStart, trimBefore);
          return true;
        } catch {
          // Keep the current buffer if the browser cannot prune it yet.
        }
      }
      return false;
    };

    const requestMse = () => {
      if (mseRequested || !ws || ws.readyState !== WebSocket.OPEN) return;
      mseRequested = true;
      if (negotiationTimer) clearTimeout(negotiationTimer);
      pc?.close();
      pc = null;
      try {
        ws.send(JSON.stringify({ type: 'mse', value: MSE_CODECS }));
        videoDecoded = false;
        mseDecodeTimer = setTimeout(handleMseFailure, 3000);
        negotiationTimer = setTimeout(() => {
          handleMseFailure();
        }, 7000);
      } catch {
        handleMseFailure();
      }
    };

    const flushFragments = () => {
      if (!mseBuffer || mseBuffer.updating || !fragmentQueue.length) return;
      if (maintainMseBuffer()) return;
      const next = fragmentQueue.shift();
      if (!next) return;
      try {
        mseBuffer.appendBuffer(next);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'QuotaExceededError') {
          fragmentQueue.unshift(next);
          return;
        }
        handleMseFailure();
      }
    };

    const start = async () => {
      if (!active) return;
      onResolutionChangeRef.current?.(null);
      updateStatus('connecting');
      mseRequested = false;
      connected = false;
      videoDecoded = false;
      try {
        const socketUrl = new URL(`wss://${hostName}:1984/api/ws`);
        socketUrl.searchParams.set('src', activeStreamKey);
        ws = new WebSocket(socketUrl);
        ws.binaryType = 'arraybuffer';
        if (
          activeStreamKey === primaryStreamKey &&
          backupStreamKey &&
          backupStreamKey !== primaryStreamKey &&
          !fallbackAttempted
        ) {
          fallbackTimer = setTimeout(() => {
            if (!connected) switchToFallback();
          }, 4000);
        }

        ws.onopen = async () => {
          if (!active || !ws || ws.readyState !== WebSocket.OPEN) return;
          if (!muted && !usingWebRtcFallback) {
            requestMse();
            return;
          }
          if (!window.RTCPeerConnection) {
            updateStatus('offline');
            ws.close();
            return;
          }
          try {
            pc = new RTCPeerConnection({ iceServers: [] });
            pc.addTransceiver('video', { direction: 'recvonly' });
            pc.addTransceiver('audio', { direction: 'recvonly' });
            pc.ontrack = (event) => {
              mediaStreamRef.current = event.streams[0] ?? null;
              if (mediaStreamRef.current) {
                connected = true;
                if (fallbackTimer) clearTimeout(fallbackTimer);
                updateStatus('live');
                reportVideoResolution();
              }
            };
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await new Promise<void>((resolve) => {
              if (pc?.iceGatheringState === 'complete') {
                resolve();
                return;
              }
              const timeout = setTimeout(resolve, 3000);
              pc!.onicegatheringstatechange = () => {
                if (pc?.iceGatheringState === 'complete') {
                  clearTimeout(timeout);
                  resolve();
                }
              };
            });
            if (!active || !pc || !ws || ws.readyState !== WebSocket.OPEN) return;
            ws.send(
              JSON.stringify({
                type: 'webrtc/offer',
                value: pc.localDescription?.sdp,
              }),
            );
            negotiationTimer = setTimeout(() => {
              updateStatus('offline');
              ws?.close();
            }, 7000);
          } catch {
            updateStatus('offline');
            ws?.close();
          }
        };

        ws.onmessage = async (event) => {
          if (!active) return;
          if (typeof event.data !== 'string') {
            if (event.data instanceof ArrayBuffer && mseBuffer) {
              if (fragmentQueue.length >= maxQueuedFragments) {
                fragmentQueue.splice(0, fragmentQueue.length - (maxQueuedFragments - 1));
              }
              fragmentQueue.push(event.data);
              flushFragments();
            } else if (event.data instanceof ArrayBuffer) {
              if (fragmentQueue.length >= maxQueuedFragments) {
                const initialFragment = fragmentQueue[0];
                const recentFragments = fragmentQueue.slice(-(maxQueuedFragments - 2));
                fragmentQueue.length = 0;
                if (initialFragment) fragmentQueue.push(initialFragment);
                fragmentQueue.push(...recentFragments);
              }
              fragmentQueue.push(event.data);
            }
            return;
          }

          try {
            const packet = JSON.parse(event.data) as SignalPacket;
            if (packet.type === 'webrtc/answer' && packet.value && pc) {
              if (negotiationTimer) clearTimeout(negotiationTimer);
              try {
                await pc.setRemoteDescription({
                  type: 'answer',
                  sdp: packet.value,
                });
                connected = true;
                if (fallbackTimer) clearTimeout(fallbackTimer);
                updateStatus('live');
              } catch {
                updateStatus('offline');
                ws?.close();
              }
            } else if (
              packet.type === 'webrtc/candidate' &&
              packet.value &&
              pc
            ) {
              await pc.addIceCandidate(
                new RTCIceCandidate({
                  candidate: packet.value,
                  sdpMLineIndex: 0,
                  sdpMid: '0',
                }),
              );
            } else if (
              packet.type === 'mse' &&
              packet.value &&
              videoRef.current
            ) {
              try {
                mseSource = new MediaSource();
                mseUrl = URL.createObjectURL(mseSource);
                videoRef.current.src = mseUrl;
                mseVideoErrorHandler = handleMseFailure;
                mseVideoDecodedHandler = markVideoDecoded;
                videoRef.current.addEventListener('error', handleMseFailure, {
                  once: true,
                });
                videoRef.current.addEventListener('loadeddata', markVideoDecoded);
                videoRef.current.addEventListener('playing', markVideoDecoded);
                const initialVideoFrameApi =
                  videoRef.current as unknown as VideoFrameCallbackApi;
                if (initialVideoFrameApi.requestVideoFrameCallback) {
                  const watchForDecodedFrame = () => {
                    const video = videoRef.current;
                    if (!active || videoDecoded || !video) {
                      return;
                    }
                    const frameApi = video as unknown as VideoFrameCallbackApi;
                    if (!frameApi.requestVideoFrameCallback) return;
                    videoFrameCallbackId = frameApi.requestVideoFrameCallback(() => {
                      videoFrameCallbackId = undefined;
                      markVideoDecoded();
                      watchForDecodedFrame();
                    });
                  };
                  watchForDecodedFrame();
                }
                mseSource.addEventListener(
                  'sourceopen',
                  () => {
                    try {
                      if (!mseSource || !MediaSource.isTypeSupported(packet.value!)) {
                        throw new Error('Unsupported MSE codec');
                      }
                      mseBuffer = mseSource.addSourceBuffer(packet.value!);
                      mseBuffer.addEventListener('updateend', () => {
                        if (!maintainMseBuffer()) flushFragments();
                      });
                      const currentSource = mseSource;
                      mseBuffer.addEventListener('error', () => {
                        if (mseSource === currentSource) handleMseFailure();
                      });
                      mseSource.addEventListener('error', () => {
                        if (mseSource === currentSource) handleMseFailure();
                      }, {
                        once: true,
                      });
                      void videoRef.current?.play().catch(() => undefined);
                      flushFragments();
                    } catch {
                      handleMseFailure();
                    }
                  },
                  { once: true },
                );
              } catch {
                handleMseFailure();
              }
            } else if (packet.type === 'error') {
              if (!mseRequested && !muted) requestMse();
              else if (mseRequested) handleMseFailure();
              else {
                updateStatus('offline');
                ws?.close();
              }
            }
          } catch {
            // Ignore malformed or unrelated websocket packets.
          }
        };

        ws.onerror = () => {
          if (mseRequested && !videoDecoded) {
            if (switchToFallback() || switchToWebRtcFallback()) return;
          }
          if (!connected && switchToFallback()) return;
          updateStatus('offline');
          ws?.close();
        };
        const socket = ws;
        ws.onclose = () => {
          if (ws !== socket) return;
          if (negotiationTimer) clearTimeout(negotiationTimer);
          if (fallbackTimer) clearTimeout(fallbackTimer);
          clearMedia();
          if (active) {
            if (mseRequested && !videoDecoded) {
              if (switchToFallback() || switchToWebRtcFallback()) return;
            }
            if (!connected && switchToFallback()) return;
            updateStatus('offline');
            scheduleReconnect();
          }
        };
      } catch {
        if (switchToFallback()) return;
        updateStatus('offline');
        scheduleReconnect();
      }
    };

    const video = videoRef.current;
    video?.addEventListener('loadedmetadata', reportVideoResolution);
    video?.addEventListener('playing', reportVideoResolution);
    video?.addEventListener('resize', reportVideoResolution);
    initialStartTimer = setTimeout(() => {
      initialStartTimer = undefined;
      void start();
    }, Math.max(0, initialStartDelayRef.current));
    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (initialStartTimer) clearTimeout(initialStartTimer);
      if (negotiationTimer) clearTimeout(negotiationTimer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (mseDecodeTimer) clearTimeout(mseDecodeTimer);
      ws?.close();
      clearMedia();
      video?.removeEventListener('loadedmetadata', reportVideoResolution);
      video?.removeEventListener('playing', reportVideoResolution);
      video?.removeEventListener('resize', reportVideoResolution);
      onResolutionChangeRef.current?.(null);
    };
  }, [camera.id, camera.online, camera.stream_key, fallbackSource, host, muted, source]);

  const streamMessage =
    status === 'configuration'
      ? {
          icon: <VideoOff size={22} />,
          title: 'STREAM NOT CONFIGURED',
          detail: 'Set branch Tailscale host and camera stream key',
        }
      : status === 'disabled'
        ? {
            icon: <VideoOff size={22} />,
            title: 'CAMERA MARKED OFFLINE',
            detail: 'Enable this camera in Devices to attempt a connection',
          }
        : status !== 'live'
          ? {
              icon: (
                <span
                  className={`status-dot ${status === 'connecting' ? 'connecting-dot' : 'offline-dot'}`}
                />
              ),
              title: status === 'connecting' ? 'CONNECTING TO CAMERA' : 'CAMERA OFFLINE',
              detail:
                status === 'connecting'
                  ? 'Waiting for direct secure stream'
                  : 'Retrying automatically with backoff',
            }
          : null;

  return (
    <div style={{ position: 'absolute', inset: 0 }}>
      <video
        ref={videoRef}
        autoPlay={playing}
        muted={muted}
        playsInline
        className="camera-video"
        style={{ visibility: status === 'live' ? 'visible' : 'hidden' }}
        onTimeUpdate={event => onTimeUpdateRef.current?.(event.currentTarget.currentTime)}
      />
      {streamMessage && (
        <div className="stream-state">
          {streamMessage.icon}
          <strong>{streamMessage.title}</strong>
          <span>{streamMessage.detail}</span>
        </div>
      )}
    </div>
  );
}
