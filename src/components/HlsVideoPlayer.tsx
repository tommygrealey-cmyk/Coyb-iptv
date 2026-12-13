import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import {
  ChevronDown,
  ChevronUp,
  Maximize2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Shield,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { IptvChannel } from '../types/coyb';

interface HlsVideoPlayerProps {
  channel: IptvChannel | null;
  onPrevChannel?: () => void;
  onNextChannel?: () => void;
  onClose?: () => void;
  autoProxyByDefault?: boolean;
  streamToken?: string | null;
}

export function HlsVideoPlayer({
  channel,
  onPrevChannel,
  onNextChannel,
  onClose,
  autoProxyByDefault = false,
  streamToken = null,
}: HlsVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const mpegtsRef = useRef<mpegts.Player | null>(null);

  const [useProxy, setUseProxy] = useState<boolean>(autoProxyByDefault);
  const [forceMpegTs, setForceMpegTs] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [aspectCover, setAspectCover] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resolutionLabel, setResolutionLabel] = useState<string>('');
  const [retryToken, setRetryToken] = useState<number>(0);

  // Automatically enable proxy for http:// streams when app is served over https://
  useEffect(() => {
    if (!channel) return;
    const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';
    const isHttpStream = channel.url.toLowerCase().startsWith('http://');
    setUseProxy(autoProxyByDefault || (isHttpsPage && isHttpStream));
    setForceMpegTs(false);
    setErrorMsg(null);
    setResolutionLabel('');
  }, [channel?.id, channel?.url, autoProxyByDefault]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel) return;

    const cleanupEngines = () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (mpegtsRef.current) {
        try {
          mpegtsRef.current.pause();
          mpegtsRef.current.unload();
          mpegtsRef.current.detachMediaElement();
          mpegtsRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        mpegtsRef.current = null;
      }
    };

    cleanupEngines();
    setIsLoading(true);
    setErrorMsg(null);

    const tokenSuffix = streamToken ? `&st=${encodeURIComponent(streamToken)}` : '';
    const effectiveRawUrl =
      forceMpegTs && /\.m3u8(\?|$)/i.test(channel.url)
        ? channel.url.replace(/\.m3u8(\?.*)?$/i, '.ts$1')
        : channel.url;

    const targetUrl = useProxy
      ? `/api/iptv/stream?url=${encodeURIComponent(effectiveRawUrl)}${tokenSuffix}`
      : effectiveRawUrl;

    const lower = effectiveRawUrl.toLowerCase().split('?')[0];
    const looksLikeDirectFile =
      lower.endsWith('.mp4') ||
      lower.endsWith('.webm') ||
      lower.endsWith('.mkv') ||
      lower.endsWith('.mov') ||
      lower.endsWith('.m4v');
    const looksLikeRawTs = forceMpegTs || lower.endsWith('.ts') || lower.endsWith('.flv');

    const attachNative = () => {
      video.src = targetUrl;
      video.play().catch(() => {
        // Autoplay may wait for gesture on some browsers
      });
    };

    if (looksLikeRawTs && mpegts.isSupported()) {
      const player = mpegts.createPlayer(
        {
          type: lower.endsWith('.flv') ? 'flv' : 'mpegts',
          isLive: channel.kind === 'live',
          url: targetUrl,
        },
        {
          enableWorker: false,
          liveBufferLatencyChasing: channel.kind === 'live',
        }
      );
      mpegtsRef.current = player;
      player.attachMediaElement(video);
      player.load();
      Promise.resolve(player.play()).catch(() => {});

      player.on(mpegts.Events.ERROR, (errType: string, errDetail: string) => {
        setIsLoading(false);
        if (!useProxy) {
          setUseProxy(true);
          return;
        }
        setErrorMsg(
          `Stream playback error (${errType}: ${errDetail}). Try toggling Relay Proxy or Reconnect.`
        );
      });
    } else if (!looksLikeDirectFile && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: channel.kind === 'live',
        backBufferLength: 30,
      });
      hlsRef.current = hls;

      hls.loadSource(targetUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        setIsLoading(false);
        if (data.levels && data.levels.length > 0) {
          const top = data.levels[data.levels.length - 1];
          if (top.height) {
            setResolutionLabel(`${top.height}p`);
          }
        }
        video.play().catch(() => {});
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        const level = hls.levels[data.level];
        if (level?.height) {
          setResolutionLabel(`${level.height}p`);
        }
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        setIsLoading(false);

        const httpCode = data.response?.code;
        if (httpCode === 401) {
          window.dispatchEvent(new CustomEvent('coyb:auth-expired'));
          setErrorMsg('Access passcode required or session expired. Enter passcode to resume streaming.');
          return;
        }

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !useProxy) {
          setUseProxy(true);
          return;
        }

        // If .m3u8 failed to load/parse on a live Xtream stream, retry automatically as raw MPEG-TS (.ts)
        if (
          !forceMpegTs &&
          mpegts.isSupported() &&
          channel.kind === 'live' &&
          (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR ||
            data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR)
        ) {
          setForceMpegTs(true);
          return;
        }

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        setErrorMsg(
          'Stream unavailable or blocked by upstream server. Try toggling Relay Proxy or switching channel.'
        );
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl') || looksLikeDirectFile) {
      attachNative();
    } else {
      attachNative();
    }

    const onPlaying = () => {
      setIsPlaying(true);
      setIsLoading(false);
    };
    const onPause = () => setIsPlaying(false);
    const onWaiting = () => setIsLoading(true);
    const onCanPlay = () => setIsLoading(false);
    const onVideoError = () => {
      setIsLoading(false);
      if (!useProxy) {
        setUseProxy(true);
      } else {
        setErrorMsg('Unable to decode this stream format in browser playback.');
      }
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('error', onVideoError);

    return () => {
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onVideoError);
      cleanupEngines();
      video.removeAttribute('src');
      video.load();
    };
  }, [channel?.id, channel?.url, useProxy, forceMpegTs, retryToken, streamToken]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
  };

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  };

  const togglePip = () => {
    const v = videoRef.current;
    if (!v) return;
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else if (v.requestPictureInPicture) {
      v.requestPictureInPicture().catch(() => {});
    }
  };

  if (!channel) {
    return (
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/10 bg-[#0D1016]">
        <img
          src="/src/assets/images/coyb_hero_cinema_1797119960589.jpg"
          alt="Coyb IPTV broadcast lounge"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover opacity-50"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#090B0F] via-[#090B0F]/60 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-6 md:p-8">
          <p className="text-xs font-medium tracking-wide text-amber-400">COYB BROADCAST STAGE</p>
          <h3 className="mt-1 text-2xl font-semibold text-white">Select a channel to start streaming</h3>
          <p className="mt-2 max-w-xl text-sm text-slate-300">
            Choose any channel from the guide, or connect your Xtream Codes login or M3U playlist URL in Playlists.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="group relative aspect-video w-full overflow-hidden rounded-xl border border-white/10 bg-black"
    >
      <video
        ref={videoRef}
        playsInline
        muted={isMuted}
        onClick={togglePlay}
        className={`h-full w-full cursor-pointer ${aspectCover ? 'object-cover' : 'object-contain'}`}
      />

      {/* Top OSD Bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-4 bg-gradient-to-b from-black/85 via-black/40 to-transparent p-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span className="font-mono-nums text-amber-400">CH {String(channel.num).padStart(3, '0')}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{channel.group}</span>
            {resolutionLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-nums">{resolutionLabel}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{useProxy ? 'Relay Proxy' : 'Direct Stream'}</span>
          </div>
          <h3 className="mt-0.5 truncate text-lg font-semibold text-white">{channel.name}</h3>
        </div>

        <div className="pointer-events-auto flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setUseProxy((p) => !p)}
            title="Toggle Relay Proxy for CORS or HTTP streams"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              useProxy
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-white/15 bg-black/50 text-slate-200 hover:bg-white/10'
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            <span>{useProxy ? 'Proxy On' : 'Direct'}</span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/15 bg-black/60 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15 whitespace-nowrap"
            >
              Close
            </button>
          )}
        </div>
      </div>

      {/* Loading or Error Center Overlay */}
      {(isLoading || errorMsg) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/70 px-6 text-center">
          {errorMsg ? (
            <div className="max-w-md space-y-3">
              <p className="text-sm font-medium text-rose-300">{errorMsg}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setUseProxy((p) => !p);
                    setRetryToken((t) => t + 1);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{useProxy ? 'Retry Direct' : 'Retry with Relay Proxy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRetryToken((t) => t + 1)}
                  className="rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-xs font-medium text-white hover:bg-white/20 whitespace-nowrap"
                >
                  Reconnect
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-amber-400 border-t-transparent" />
              <p className="text-xs font-medium text-slate-300">Buffering broadcast stream...</p>
            </div>
          )}
        </div>
      )}

      {/* Bottom Transport Controls */}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-4 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-4 py-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 transition-colors"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={toggleMute}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 transition-colors"
          >
            {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          {onPrevChannel && (
            <button
              type="button"
              onClick={onPrevChannel}
              aria-label="Previous channel"
              className="inline-flex h-9 items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 whitespace-nowrap"
            >
              <ChevronUp className="h-3.5 w-3.5" />
              <span>Prev</span>
            </button>
          )}
          {onNextChannel && (
            <button
              type="button"
              onClick={onNextChannel}
              aria-label="Next channel"
              className="inline-flex h-9 items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 whitespace-nowrap"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              <span>Next</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAspectCover((v) => !v)}
            className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/20 whitespace-nowrap"
          >
            {aspectCover ? 'Fill Screen' : 'Fit Frame'}
          </button>
          <button
            type="button"
            onClick={togglePip}
            aria-label="Picture in Picture"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
          >
            <PictureInPicture2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label="Fullscreen"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
