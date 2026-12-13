import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Radio, Volume2, VolumeX, X } from 'lucide-react';

interface PersistentAudioBarProps {
  track: { title: string; subtitle: string; url: string } | null;
  onClose: () => void;
  streamToken?: string | null;
}

export function PersistentAudioBar({ track, onClose, streamToken = null }: PersistentAudioBarProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [useProxy, setUseProxy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!track) return;
    const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
    const isHttpStream = track.url.toLowerCase().startsWith('http://');
    setUseProxy(isHttps && isHttpStream);
    setErrorMsg(null);
  }, [track?.url]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !track) return;

    const tokenSuffix = streamToken ? `&st=${encodeURIComponent(streamToken)}` : '';
    const src = useProxy
      ? `/api/iptv/stream?url=${encodeURIComponent(track.url)}${tokenSuffix}`
      : track.url;
    audio.src = src;
    audio.play().catch(() => {});

    const onPlay = () => {
      setIsPlaying(true);
      setErrorMsg(null);
    };
    const onPause = () => setIsPlaying(false);
    const onError = () => {
      if (!useProxy) {
        setUseProxy(true);
      } else {
        setIsPlaying(false);
        setErrorMsg('Audio stream unreachable');
      }
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('error', onError);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    };
  }, [track?.url, useProxy, streamToken]);

  if (!track) return null;

  const togglePlay = () => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) a.play().catch(() => {});
    else a.pause();
  };

  const toggleMute = () => {
    const a = audioRef.current;
    if (!a) return;
    a.muted = !a.muted;
    setIsMuted(a.muted);
  };

  return (
    <div className="fixed bottom-4 right-4 left-4 z-40 mx-auto max-w-2xl rounded-xl border border-white/15 bg-[#12161F]/95 px-4 py-2.5 backdrop-blur-md">
      <audio ref={audioRef} />
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <Radio className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-white">{track.title}</p>
            <p className="truncate text-[11px] text-slate-400">
              {errorMsg ? <span className="text-rose-300">{errorMsg}</span> : track.subtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause radio' : 'Play radio'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={toggleMute}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
          >
            {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audio player"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
