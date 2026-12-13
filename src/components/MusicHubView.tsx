import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Disc3,
  ExternalLink,
  KeyRound,
  LogIn,
  LogOut,
  Music,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  User,
  Volume2,
  Waves,
  Youtube,
} from 'lucide-react';
import type {
  MusicAccountEntry,
  MusicAccountProviderStatus,
  MusicItem,
  MusicProvider,
  OAuthMusicProvider,
  RadioStation,
} from '../types/coyb';
import { RADIO_GENRES } from '../data/presets';
import { detectMusicProvider, isValidHttpUrl } from '../utils/mediaParsers';

interface MusicHubViewProps {
  library: MusicItem[];
  onAddMusicItem: (item: MusicItem) => void;
  onRemoveMusicItem: (id: string) => void;
  activeAudioTrack: { title: string; subtitle: string; url: string } | null;
  onPlayAudioStream: (track: { title: string; subtitle: string; url: string }) => void;
}

type MusicTab = 'spotify' | 'youtube' | 'soundcloud' | 'mixcloud' | 'radio' | 'streams';

interface AppMeta {
  id: OAuthMusicProvider;
  name: string;
  shortLabel: string;
  tagline: string;
  webAppUrl: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  accentText: string;
  accentBorder: string;
  accentBg: string;
  samplePlaceholder: string;
}

const APP_META: Record<OAuthMusicProvider, AppMeta> = {
  spotify: {
    id: 'spotify',
    name: 'Spotify',
    shortLabel: 'Spotify App',
    tagline: 'Sign in with your Spotify account to stream your personal playlists and liked tracks.',
    webAppUrl: 'https://open.spotify.com',
    clientIdEnv: 'SPOTIFY_CLIENT_ID',
    clientSecretEnv: 'SPOTIFY_CLIENT_SECRET',
    accentText: 'text-emerald-400',
    accentBorder: 'border-emerald-500/30',
    accentBg: 'bg-emerald-500/10',
    samplePlaceholder: 'https://open.spotify.com/playlist/...',
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube & YT Music',
    shortLabel: 'YouTube App',
    tagline: 'Connect your YouTube account to access your saved playlists, mixes, and liked videos.',
    webAppUrl: 'https://music.youtube.com',
    clientIdEnv: 'YOUTUBE_CLIENT_ID',
    clientSecretEnv: 'YOUTUBE_CLIENT_SECRET',
    accentText: 'text-rose-400',
    accentBorder: 'border-rose-500/30',
    accentBg: 'bg-rose-500/10',
    samplePlaceholder: 'https://www.youtube.com/playlist?list=...',
  },
  soundcloud: {
    id: 'soundcloud',
    name: 'SoundCloud',
    shortLabel: 'SoundCloud App',
    tagline: 'Log in to your SoundCloud profile to load your sets, reposts, and liked tracks.',
    webAppUrl: 'https://soundcloud.com',
    clientIdEnv: 'SOUNDCLOUD_CLIENT_ID',
    clientSecretEnv: 'SOUNDCLOUD_CLIENT_SECRET',
    accentText: 'text-orange-400',
    accentBorder: 'border-orange-500/30',
    accentBg: 'bg-orange-500/10',
    samplePlaceholder: 'https://soundcloud.com/artist/sets/...',
  },
  mixcloud: {
    id: 'mixcloud',
    name: 'Mixcloud',
    shortLabel: 'Mixcloud App',
    tagline: 'Sign in to Mixcloud to stream your DJ cloudcasts, radio shows, and favorite mixes.',
    webAppUrl: 'https://www.mixcloud.com',
    clientIdEnv: 'MIXCLOUD_CLIENT_ID',
    clientSecretEnv: 'MIXCLOUD_CLIENT_SECRET',
    accentText: 'text-sky-400',
    accentBorder: 'border-sky-500/30',
    accentBg: 'bg-sky-500/10',
    samplePlaceholder: 'https://www.mixcloud.com/dj/mix-name/',
  },
};

const OAUTH_PROVIDER_ORDER: OAuthMusicProvider[] = ['spotify', 'youtube', 'soundcloud', 'mixcloud'];

function isOAuthTab(t: MusicTab | MusicProvider): t is OAuthMusicProvider {
  return t === 'spotify' || t === 'youtube' || t === 'soundcloud' || t === 'mixcloud';
}

function ProviderIcon({ provider, className }: { provider: OAuthMusicProvider; className?: string }) {
  switch (provider) {
    case 'spotify':
      return <Disc3 className={className} />;
    case 'youtube':
      return <Youtube className={className} />;
    case 'soundcloud':
      return <Cloud className={className} />;
    case 'mixcloud':
      return <Waves className={className} />;
  }
}

export function MusicHubView({
  library,
  onAddMusicItem,
  onRemoveMusicItem,
  activeAudioTrack,
  onPlayAudioStream,
}: MusicHubViewProps) {
  const [tab, setTab] = useState<MusicTab>('spotify');
  const [urlInput, setUrlInput] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const [activeEmbedItem, setActiveEmbedItem] = useState<MusicItem | null>(
    () => library.find((m) => m.provider === 'spotify') || library[0] || null
  );

  // OAuth account statuses & synced libraries
  const [authStatuses, setAuthStatuses] = useState<
    Partial<Record<OAuthMusicProvider, MusicAccountProviderStatus>>
  >({});
  const [accountLibraries, setAccountLibraries] = useState<
    Partial<Record<OAuthMusicProvider, MusicAccountEntry[]>>
  >({});
  const [loadingAccountLib, setLoadingAccountLib] = useState<
    Partial<Record<OAuthMusicProvider, boolean>>
  >({});
  const [connectingProvider, setConnectingProvider] = useState<OAuthMusicProvider | null>(null);
  const [authError, setAuthError] = useState<Partial<Record<OAuthMusicProvider, string>>>({});
  const [showSetupGuide, setShowSetupGuide] = useState<Partial<Record<OAuthMusicProvider, boolean>>>({});
  const [copiedUriFor, setCopiedUriFor] = useState<OAuthMusicProvider | null>(null);

  const popupRef = useRef<Window | null>(null);
  const popupTimerRef = useRef<number | null>(null);

  // Live Radio state
  const [radioGenre, setRadioGenre] = useState('lofi');
  const [radioSearch, setRadioSearch] = useState('');
  const [stations, setStations] = useState<RadioStation[]>([]);
  const [loadingRadio, setLoadingRadio] = useState(false);
  const [radioError, setRadioError] = useState<string | null>(null);
  const [failedThumbnails, setFailedThumbnails] = useState<Record<string, boolean>>({});

  const loadAccountLibrary = useCallback(async (provider: OAuthMusicProvider) => {
    setLoadingAccountLib((prev) => ({ ...prev, [provider]: true }));
    setAuthError((prev) => ({ ...prev, [provider]: undefined }));
    try {
      const res = await fetch(`/api/music/account/${provider}/library`, {
        credentials: 'include',
      });
      const data = (await res.json()) as {
        items?: MusicAccountEntry[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Unable to sync ${APP_META[provider].name} library.`);
      }
      const entries = data.items || [];
      setAccountLibraries((prev) => ({ ...prev, [provider]: entries }));
    } catch (err) {
      setAuthError((prev) => ({
        ...prev,
        [provider]: err instanceof Error ? err.message : 'Unable to fetch account library.',
      }));
    } finally {
      setLoadingAccountLib((prev) => ({ ...prev, [provider]: false }));
    }
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/music/auth/status', {
        credentials: 'include',
      });
      if (!res.ok) return;
      const data = (await res.json()) as { providers?: MusicAccountProviderStatus[] };
      const map: Partial<Record<OAuthMusicProvider, MusicAccountProviderStatus>> = {};
      for (const entry of data.providers || []) {
        map[entry.provider] = entry;
      }
      setAuthStatuses(map);

      for (const p of OAUTH_PROVIDER_ORDER) {
        if (map[p]?.connected) {
          loadAccountLibrary(p);
        }
      }
    } catch {
      // Ignore network hiccups on initial load
    }
  }, [loadAccountLibrary]);

  useEffect(() => {
    refreshAuthStatus();
  }, [refreshAuthStatus]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data as {
        type?: string;
        provider?: OAuthMusicProvider;
        error?: string;
      } | null;
      if (!data || typeof data.type !== 'string') return;

      if (data.type === 'OAUTH_AUTH_SUCCESS' && data.provider) {
        const provider = data.provider;
        setConnectingProvider(null);
        setAuthError((prev) => ({ ...prev, [provider]: undefined }));
        if (popupTimerRef.current) {
          window.clearInterval(popupTimerRef.current);
          popupTimerRef.current = null;
        }
        refreshAuthStatus();
      } else if (data.type === 'OAUTH_AUTH_ERROR' && data.provider) {
        const provider = data.provider;
        setConnectingProvider(null);
        setAuthError((prev) => ({
          ...prev,
          [provider]: data.error || 'Authentication was not completed.',
        }));
        if (popupTimerRef.current) {
          window.clearInterval(popupTimerRef.current);
          popupTimerRef.current = null;
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (popupTimerRef.current) {
        window.clearInterval(popupTimerRef.current);
      }
    };
  }, [refreshAuthStatus]);

  const handleSignIn = async (provider: OAuthMusicProvider) => {
    const status = authStatuses[provider];
    if (status && !status.configured) {
      setShowSetupGuide((prev) => ({ ...prev, [provider]: true }));
      return;
    }

    setConnectingProvider(provider);
    setAuthError((prev) => ({ ...prev, [provider]: undefined }));

    try {
      const res = await fetch(`/api/music/auth/${provider}/url`, {
        credentials: 'include',
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setShowSetupGuide((prev) => ({ ...prev, [provider]: true }));
        throw new Error(data.error || `Could not start ${APP_META[provider].name} sign in.`);
      }

      const popup = window.open(
        data.url,
        `coyb_oauth_${provider}`,
        'width=560,height=680,resizable=yes,scrollbars=yes'
      );
      if (!popup) {
        setConnectingProvider(null);
        setAuthError((prev) => ({
          ...prev,
          [provider]: 'Popup was blocked by your browser. Please allow popups and try again.',
        }));
        return;
      }

      popupRef.current = popup;
      if (popupTimerRef.current) {
        window.clearInterval(popupTimerRef.current);
      }
      popupTimerRef.current = window.setInterval(() => {
        if (!popupRef.current || popupRef.current.closed) {
          if (popupTimerRef.current) {
            window.clearInterval(popupTimerRef.current);
            popupTimerRef.current = null;
          }
          popupRef.current = null;
          setConnectingProvider(null);
          refreshAuthStatus();
        }
      }, 500);
    } catch (err) {
      setConnectingProvider(null);
      setAuthError((prev) => ({
        ...prev,
        [provider]: err instanceof Error ? err.message : 'Unable to start sign in.',
      }));
    }
  };

  const handleSignOut = async (provider: OAuthMusicProvider) => {
    try {
      await fetch(`/api/music/auth/${provider}/logout`, {
        method: 'POST',
        credentials: 'include',
      });
      setAccountLibraries((prev) => ({ ...prev, [provider]: undefined }));
      setAuthStatuses((prev) => ({
        ...prev,
        [provider]: prev[provider]
          ? { ...prev[provider]!, connected: false, profile: undefined }
          : undefined,
      }));
    } catch {
      // Ignore logout failure
    }
  };

  const handleCopyRedirectUri = async (provider: OAuthMusicProvider, uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUriFor(provider);
      window.setTimeout(() => setCopiedUriFor(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const fetchRadioStations = async (genre: string, query: string) => {
    setLoadingRadio(true);
    setRadioError(null);
    try {
      const params = new URLSearchParams();
      if (query.trim()) {
        params.set('q', query.trim());
      } else {
        params.set('tag', genre);
      }
      const res = await fetch(`/api/music/radio?${params.toString()}`);
      const data = (await res.json()) as { stations?: RadioStation[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load radio stations.');
      }
      setStations(data.stations || []);
    } catch (err) {
      setRadioError(err instanceof Error ? err.message : 'Unable to fetch stations.');
    } finally {
      setLoadingRadio(false);
    }
  };

  useEffect(() => {
    if (tab === 'radio' && stations.length === 0 && !loadingRadio) {
      fetchRadioStations(radioGenre, '');
    }
  }, [tab]);

  const handleImportLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportError(null);
    const detected = detectMusicProvider(urlInput);
    if (!detected) {
      setImportError(
        'Enter a valid Spotify, YouTube, SoundCloud, Mixcloud link, or direct MP3/AAC stream URL.'
      );
      return;
    }

    setImporting(true);
    let resolvedTitle = customTitle.trim();
    let resolvedAuthor = '';
    let resolvedThumb = '';

    if (
      detected.provider === 'spotify' ||
      detected.provider === 'youtube' ||
      detected.provider === 'soundcloud' ||
      detected.provider === 'mixcloud'
    ) {
      try {
        const res = await fetch(`/api/music/oembed?url=${encodeURIComponent(detected.normalizedUrl)}`);
        if (res.ok) {
          const meta = (await res.json()) as {
            title?: string;
            author?: string;
            thumbnail?: string;
          };
          if (!resolvedTitle && meta.title) resolvedTitle = meta.title;
          if (meta.author) resolvedAuthor = meta.author;
          if (meta.thumbnail) resolvedThumb = meta.thumbnail;
        }
      } catch {
        // Metadata lookup is best-effort
      }
    }

    const providerLabel: Record<MusicProvider, string> = {
      spotify: 'Spotify',
      youtube: 'YouTube',
      soundcloud: 'SoundCloud',
      mixcloud: 'Mixcloud',
      radio: 'Live Radio',
      direct: 'Direct Audio Stream',
    };

    const newItem: MusicItem = {
      id: `${detected.provider}-${Date.now()}`,
      provider: detected.provider,
      title: resolvedTitle || `${providerLabel[detected.provider]} Mix`,
      subtitle: resolvedAuthor || providerLabel[detected.provider],
      sourceUrl: detected.normalizedUrl,
      embedUrl: detected.embedUrl,
      thumbnail: resolvedThumb || undefined,
      addedAt: new Date().toISOString(),
    };

    onAddMusicItem(newItem);
    setUrlInput('');
    setCustomTitle('');
    setImporting(false);

    if (detected.provider === 'spotify') {
      setTab('spotify');
      setActiveEmbedItem(newItem);
    } else if (detected.provider === 'youtube') {
      setTab('youtube');
      setActiveEmbedItem(newItem);
    } else if (detected.provider === 'soundcloud') {
      setTab('soundcloud');
      setActiveEmbedItem(newItem);
    } else if (detected.provider === 'mixcloud') {
      setTab('mixcloud');
      setActiveEmbedItem(newItem);
    } else {
      setTab('streams');
      onPlayAudioStream({
        title: newItem.title,
        subtitle: newItem.subtitle,
        url: newItem.sourceUrl,
      });
    }
  };

  const providerLibraries = useMemo(
    () => ({
      spotify: library.filter((i) => i.provider === 'spotify'),
      youtube: library.filter((i) => i.provider === 'youtube'),
      soundcloud: library.filter((i) => i.provider === 'soundcloud'),
      mixcloud: library.filter((i) => i.provider === 'mixcloud'),
      streams: library.filter((i) => i.provider === 'direct'),
    }),
    [library]
  );

  const playAccountEntry = (entry: MusicAccountEntry) => {
    setActiveEmbedItem({
      id: entry.id,
      provider: entry.provider,
      title: entry.title,
      subtitle: entry.subtitle,
      sourceUrl: entry.sourceUrl,
      embedUrl: entry.embedUrl,
      thumbnail: entry.thumbnail,
      addedAt: new Date().toISOString(),
    });
  };

  const pinAccountEntryToDeck = (entry: MusicAccountEntry) => {
    if (library.some((item) => item.sourceUrl === entry.sourceUrl)) return;
    onAddMusicItem({
      id: `${entry.provider}-${Date.now()}`,
      provider: entry.provider,
      title: entry.title,
      subtitle: entry.subtitle,
      sourceUrl: entry.sourceUrl,
      embedUrl: entry.embedUrl,
      thumbnail: entry.thumbnail,
      addedAt: new Date().toISOString(),
    });
  };

  const activeOAuthTab = isOAuthTab(tab) ? tab : null;
  const activeMeta = activeOAuthTab ? APP_META[activeOAuthTab] : null;
  const activeStatus = activeOAuthTab ? authStatuses[activeOAuthTab] : undefined;
  const activeSyncedEntries = activeOAuthTab ? accountLibraries[activeOAuthTab] || [] : [];
  const activeSavedList = activeOAuthTab
    ? providerLibraries[activeOAuthTab]
    : providerLibraries.streams;

  const currentRedirectUri =
    activeStatus?.redirectUri ||
    (typeof window !== 'undefined' && activeOAuthTab
      ? `${window.location.origin}/auth/${activeOAuthTab}/callback`
      : '');

  return (
    <div className="space-y-8">
      {/* Music Lounge Hero + Quick Link Importer */}
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0F131B]">
        <div className="grid items-stretch lg:grid-cols-12">
          <div className="relative min-h-[220px] lg:col-span-5">
            <img
              src="/src/assets/images/coyb_music_studio_1797119961101.jpg"
              alt="Coyb Hi-Fi Music Lounge"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0F131B] via-[#0F131B]/55 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:via-[#0F131B]/45 lg:to-[#0F131B]" />
            <div className="absolute bottom-5 left-5 right-5">
              <p className="text-xs font-semibold tracking-wider text-amber-400">COYB MUSIC APPS</p>
              <h2 className="mt-1 text-2xl font-semibold text-white">
                Spotify, YouTube, SoundCloud &amp; Mixcloud
              </h2>
            </div>
          </div>

          <div className="flex flex-col justify-center p-6 lg:col-span-7">
            <h3 className="text-base font-semibold text-white">
              Connect your music accounts or paste any playlist, mix, or stream URL
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Sign into Spotify, YouTube, SoundCloud, or Mixcloud below to browse your own playlists and sets, or add direct links below.
            </p>

            <form onSubmit={handleImportLink} className="mt-4 space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="Spotify, YouTube, SoundCloud, Mixcloud, or MP3 URL"
                  className="sm:col-span-2 rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 font-mono text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                />
                <input
                  type="text"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Optional title"
                  className="rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                />
              </div>

              {importError && <p className="text-xs text-rose-300">{importError}</p>}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span>Spotify</span>
                  <span aria-hidden="true">·</span>
                  <span>YouTube</span>
                  <span aria-hidden="true">·</span>
                  <span>SoundCloud</span>
                  <span aria-hidden="true">·</span>
                  <span>Mixcloud</span>
                  <span aria-hidden="true">·</span>
                  <span>Direct MP3/AAC</span>
                </div>
                <button
                  type="submit"
                  disabled={importing}
                  className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{importing ? 'Adding...' : 'Add to Music Deck'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Direct Music App Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-4">
        {OAUTH_PROVIDER_ORDER.map((providerId) => {
          const meta = APP_META[providerId];
          const status = authStatuses[providerId];
          const isActive = tab === providerId;
          return (
            <button
              key={providerId}
              type="button"
              onClick={() => {
                setTab(providerId);
                const firstSaved = providerLibraries[providerId][0];
                const firstSynced = (accountLibraries[providerId] || [])[0];
                if (activeEmbedItem?.provider !== providerId) {
                  if (firstSynced) {
                    playAccountEntry(firstSynced);
                  } else if (firstSaved) {
                    setActiveEmbedItem(firstSaved);
                  }
                }
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                isActive
                  ? 'bg-amber-500 text-slate-950'
                  : 'border border-white/10 bg-[#0F131B] text-slate-300 hover:text-white'
              }`}
            >
              <ProviderIcon provider={providerId} className="h-4 w-4" />
              <span>{meta.shortLabel}</span>
              {status?.connected && (
                <span
                  className={`h-2 w-2 rounded-full ${isActive ? 'bg-slate-950' : 'bg-emerald-400'}`}
                  title="Signed in"
                />
              )}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setTab('radio')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
            tab === 'radio'
              ? 'bg-amber-500 text-slate-950'
              : 'border border-white/10 bg-[#0F131B] text-slate-300 hover:text-white'
          }`}
        >
          <Radio className="h-4 w-4" />
          <span>Live Global Radio</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('streams')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
            tab === 'streams'
              ? 'bg-amber-500 text-slate-950'
              : 'border border-white/10 bg-[#0F131B] text-slate-300 hover:text-white'
          }`}
        >
          <Music className="h-4 w-4" />
          <span>Audio Streams ({providerLibraries.streams.length})</span>
        </button>
      </div>

      {/* Tab Content */}
      {tab === 'radio' ? (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {RADIO_GENRES.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setRadioGenre(g.id);
                    setRadioSearch('');
                    fetchRadioStations(g.id, '');
                  }}
                  className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    radioGenre === g.id && !radioSearch
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'border border-white/10 bg-[#0F131B] text-slate-300 hover:text-white'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                fetchRadioStations(radioGenre, radioSearch);
              }}
              className="flex items-center gap-2 shrink-0"
            >
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={radioSearch}
                  onChange={(e) => setRadioSearch(e.target.value)}
                  placeholder="Search radio station..."
                  className="w-56 rounded-lg border border-white/10 bg-[#0F131B] py-2 pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="rounded-lg border border-white/15 bg-[#161B24] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E2532] whitespace-nowrap"
              >
                Search
              </button>
            </form>
          </div>

          {radioError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              {radioError}
            </div>
          )}

          {loadingRadio ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-20 animate-pulse rounded-xl border border-white/10 bg-[#0F131B]"
                />
              ))}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {stations.map((st) => {
                const isPlayingNow = activeAudioTrack?.url === st.url;
                const showFavicon = st.favicon && !failedThumbnails[st.id];
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() =>
                      onPlayAudioStream({
                        title: st.name,
                        subtitle: `${st.country} · ${st.codec} ${st.bitrate}kbps`,
                        url: st.url,
                      })
                    }
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors ${
                      isPlayingNow
                        ? 'border-amber-500/60 bg-amber-500/10'
                        : 'border-white/10 bg-[#0F131B] hover:border-white/25 hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#161B24]">
                        {showFavicon ? (
                          <img
                            src={st.favicon}
                            alt={st.name}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedThumbnails((prev) => ({ ...prev, [st.id]: true }))
                            }
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Radio className="h-5 w-5 text-amber-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-white">{st.name}</p>
                        <p className="mt-0.5 truncate text-xs text-slate-400">
                          {st.country} <span aria-hidden="true">·</span>{' '}
                          <span className="font-mono-nums">
                            {st.codec} {st.bitrate}k
                          </span>
                        </p>
                      </div>
                    </div>

                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/5 text-amber-400">
                      {isPlayingNow ? <Volume2 className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Direct App Account Login & Launcher Bar (for Spotify, YouTube, SoundCloud, Mixcloud) */}
          {activeOAuthTab && activeMeta && (
            <div className="rounded-xl border border-white/10 bg-[#0F131B] p-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-start gap-3.5">
                  <div
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border ${activeMeta.accentBorder} ${activeMeta.accentBg}`}
                  >
                    <ProviderIcon
                      provider={activeOAuthTab}
                      className={`h-6 w-6 ${activeMeta.accentText}`}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`font-semibold ${activeMeta.accentText}`}>
                        {activeMeta.name}
                      </span>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span className="text-slate-400">
                        {activeStatus?.connected
                          ? `Signed in as ${activeStatus.profile?.name || 'Account'}`
                          : activeStatus?.configured
                            ? 'Ready to sign in'
                            : 'OAuth credentials needed for in-app account sync'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-300">{activeMeta.tagline}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {activeStatus?.connected ? (
                    <>
                      <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#090B0F] px-3 py-1.5">
                        {activeStatus.profile?.avatar &&
                        !failedThumbnails[`avatar-${activeOAuthTab}`] ? (
                          <img
                            src={activeStatus.profile.avatar}
                            alt={activeStatus.profile.name}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedThumbnails((prev) => ({
                                ...prev,
                                [`avatar-${activeOAuthTab}`]: true,
                              }))
                            }
                            className="h-6 w-6 rounded-full object-cover"
                          />
                        ) : (
                          <User className="h-4 w-4 text-slate-400" />
                        )}
                        <span className="max-w-[140px] truncate text-xs font-medium text-white">
                          {activeStatus.profile?.name || 'Connected'}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => loadAccountLibrary(activeOAuthTab)}
                        disabled={Boolean(loadingAccountLib[activeOAuthTab])}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#161B24] px-3 py-2 text-xs font-medium text-white hover:bg-[#1E2532] disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${loadingAccountLib[activeOAuthTab] ? 'animate-spin' : ''}`}
                        />
                        <span>Sync Library</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSignOut(activeOAuthTab)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/20 whitespace-nowrap"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign Out</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handleSignIn(activeOAuthTab)}
                        disabled={connectingProvider === activeOAuthTab}
                        className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        <span>
                          {connectingProvider === activeOAuthTab
                            ? 'Waiting for login...'
                            : `Sign in with ${activeMeta.name}`}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setShowSetupGuide((prev) => ({
                            ...prev,
                            [activeOAuthTab]: !prev[activeOAuthTab],
                          }))
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#161B24] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2532] whitespace-nowrap"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                        <span>App Setup</span>
                      </button>
                    </>
                  )}

                  <a
                    href={activeMeta.webAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#161B24] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2532] whitespace-nowrap"
                  >
                    <span>Open {activeMeta.name} App</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>

              {authError[activeOAuthTab] && (
                <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
                  {authError[activeOAuthTab]}
                </p>
              )}

              {(showSetupGuide[activeOAuthTab] ||
                (activeStatus && !activeStatus.configured && !activeStatus.connected)) && (
                <div className="mt-4 rounded-lg border border-amber-500/25 bg-[#090B0F] p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-amber-300">
                      {activeMeta.name} Account Login Setup
                    </p>
                    <span className="text-slate-400">
                      Secrets: <code className="text-slate-200">{activeMeta.clientIdEnv}</code> &amp;{' '}
                      <code className="text-slate-200">{activeMeta.clientSecretEnv}</code>
                    </span>
                  </div>
                  <p className="mt-1.5 text-slate-400">
                    Add your {activeMeta.name} developer client keys in Settings → Secrets, and register this exact redirect callback URL in your {activeMeta.name} app dashboard:
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <code className="flex-1 truncate rounded border border-white/10 bg-[#0F131B] px-3 py-1.5 font-mono text-[11px] text-slate-200">
                      {currentRedirectUri}
                    </code>
                    <button
                      type="button"
                      onClick={() => handleCopyRedirectUri(activeOAuthTab, currentRedirectUri)}
                      className="inline-flex items-center gap-1.5 rounded border border-white/15 bg-[#161B24] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#1E2532] whitespace-nowrap"
                    >
                      {copiedUriFor === activeOAuthTab ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Callback URL</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Library Lists + Embedded App Player */}
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left: Account Synced Library + Saved Music Deck */}
            <div className="space-y-5 lg:col-span-5">
              {activeOAuthTab && activeStatus?.connected && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold tracking-wider text-amber-400">
                      YOUR {activeMeta?.name.toUpperCase()} ACCOUNT LIBRARY
                    </h4>
                    <span className="font-mono-nums text-xs text-slate-400">
                      {activeSyncedEntries.length} items
                    </span>
                  </div>

                  {loadingAccountLib[activeOAuthTab] ? (
                    <div className="space-y-2">
                      {Array.from({ length: 3 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="h-16 animate-pulse rounded-xl border border-white/10 bg-[#0F131B]"
                        />
                      ))}
                    </div>
                  ) : activeSyncedEntries.length === 0 ? (
                    <div className="rounded-xl border border-white/10 bg-[#0F131B] p-5 text-center text-xs text-slate-400">
                      No playlists or tracks returned from this account yet. Click Sync Library or add a direct link above.
                    </div>
                  ) : (
                    <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                      {activeSyncedEntries.map((entry) => {
                        const isActive = activeEmbedItem?.sourceUrl === entry.sourceUrl;
                        const showThumb = entry.thumbnail && !failedThumbnails[entry.id];
                        const alreadyPinned = library.some(
                          (item) => item.sourceUrl === entry.sourceUrl
                        );

                        return (
                          <div
                            key={entry.id}
                            className={`flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors ${
                              isActive
                                ? 'border-amber-500/60 bg-amber-500/10'
                                : 'border-white/10 bg-[#0F131B] hover:border-white/25'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => playAccountEntry(entry)}
                              className="flex min-w-0 flex-1 items-center gap-3 text-left"
                            >
                              <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#161B24]">
                                {showThumb ? (
                                  <img
                                    src={entry.thumbnail}
                                    alt={entry.title}
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setFailedThumbnails((prev) => ({
                                        ...prev,
                                        [entry.id]: true,
                                      }))
                                    }
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <ProviderIcon
                                    provider={entry.provider}
                                    className={`h-5 w-5 ${APP_META[entry.provider].accentText}`}
                                  />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold text-white">
                                  {entry.title}
                                </p>
                                <p className="mt-0.5 truncate text-xs text-slate-400">
                                  {entry.subtitle}
                                </p>
                              </div>
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => pinAccountEntryToDeck(entry)}
                                disabled={alreadyPinned}
                                title={alreadyPinned ? 'Saved to Music Deck' : 'Save to Music Deck'}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-amber-400 disabled:text-emerald-400"
                              >
                                {alreadyPinned ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <Plus className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <a
                                href={isValidHttpUrl(entry.sourceUrl) ? entry.sourceUrl : '#'}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Open in provider app"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold tracking-wider text-slate-400">
                    {activeMeta ? `SAVED ${activeMeta.name.toUpperCase()} DECK` : 'DIRECT AUDIO STREAMS'}
                  </h4>
                  <span className="font-mono-nums text-xs text-slate-500">
                    {activeSavedList.length} saved
                  </span>
                </div>

                {activeSavedList.length === 0 ? (
                  <div className="rounded-xl border border-white/10 bg-[#0F131B] p-7 text-center">
                    <p className="text-sm font-medium text-white">
                      {activeMeta
                        ? `No saved ${activeMeta.name} links yet`
                        : 'No direct audio streams saved yet'}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {activeMeta
                        ? `Sign in above or paste any ${activeMeta.name} URL (${activeMeta.samplePlaceholder}) in the bar at the top.`
                        : 'Paste any direct MP3, AAC, or radio stream URL in the top bar.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {activeSavedList.map((item) => {
                      const isActive =
                        item.provider === 'direct'
                          ? activeAudioTrack?.url === item.sourceUrl
                          : activeEmbedItem?.id === item.id;
                      const showThumb = item.thumbnail && !failedThumbnails[item.id];

                      return (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors ${
                            isActive
                              ? 'border-amber-500/60 bg-amber-500/10'
                              : 'border-white/10 bg-[#0F131B] hover:border-white/25'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (item.provider === 'direct') {
                                onPlayAudioStream({
                                  title: item.title,
                                  subtitle: item.subtitle,
                                  url: item.sourceUrl,
                                });
                              } else {
                                setActiveEmbedItem(item);
                              }
                            }}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#161B24]">
                              {showThumb ? (
                                <img
                                  src={item.thumbnail}
                                  alt={item.title}
                                  referrerPolicy="no-referrer"
                                  onError={() =>
                                    setFailedThumbnails((prev) => ({ ...prev, [item.id]: true }))
                                  }
                                  className="h-full w-full object-cover"
                                />
                              ) : isOAuthTab(item.provider) ? (
                                <ProviderIcon
                                  provider={item.provider}
                                  className={`h-5 w-5 ${APP_META[item.provider].accentText}`}
                                />
                              ) : (
                                <Music className="h-5 w-5 text-amber-400" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-white">
                                {item.title}
                              </p>
                              <p className="mt-0.5 truncate text-xs text-slate-400">
                                {item.subtitle}
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <a
                              href={isValidHttpUrl(item.sourceUrl) ? item.sourceUrl : '#'}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open in provider app"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() => onRemoveMusicItem(item.id)}
                              title="Remove from library"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/10 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Interactive Embedded App Player */}
            <div className="lg:col-span-7">
              <div className="rounded-xl border border-white/10 bg-[#0F131B] p-5">
                {activeEmbedItem && activeEmbedItem.embedUrl ? (
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-amber-400">
                          {activeEmbedItem.subtitle}
                        </p>
                        <h3 className="mt-0.5 truncate text-lg font-semibold text-white">
                          {activeEmbedItem.title}
                        </h3>
                      </div>
                      <a
                        href={
                          isValidHttpUrl(activeEmbedItem.sourceUrl)
                            ? activeEmbedItem.sourceUrl
                            : '#'
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 whitespace-nowrap shrink-0"
                      >
                        <span>Open in App</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>

                    {activeEmbedItem.provider === 'spotify' ? (
                      <iframe
                        title={activeEmbedItem.title}
                        src={activeEmbedItem.embedUrl}
                        width="100%"
                        height="380"
                        allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                        loading="lazy"
                        className="rounded-xl border-0 bg-black"
                      />
                    ) : activeEmbedItem.provider === 'youtube' ? (
                      <div className="aspect-video w-full overflow-hidden rounded-xl bg-black">
                        <iframe
                          key={activeEmbedItem.id}
                          title={activeEmbedItem.title}
                          src={activeEmbedItem.embedUrl}
                          width="100%"
                          height="100%"
                          referrerPolicy="strict-origin-when-cross-origin"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                          allowFullScreen
                          className="h-full w-full border-0"
                        />
                      </div>
                    ) : activeEmbedItem.provider === 'mixcloud' ? (
                      <iframe
                        title={activeEmbedItem.title}
                        src={activeEmbedItem.embedUrl}
                        width="100%"
                        height="240"
                        allow="autoplay; encrypted-media"
                        className="rounded-xl border-0 bg-black"
                      />
                    ) : (
                      <iframe
                        title={activeEmbedItem.title}
                        src={activeEmbedItem.embedUrl}
                        width="100%"
                        height="320"
                        allow="autoplay"
                        className="rounded-xl border-0 bg-black"
                      />
                    )}
                  </div>
                ) : (
                  <div className="py-16 text-center">
                    <Music className="mx-auto h-8 w-8 text-slate-500" />
                    <h4 className="mt-3 text-base font-semibold text-white">
                      Select a playlist, set, or mix
                    </h4>
                    <p className="mt-1 text-xs text-slate-400">
                      Sign in to sync your personal library or choose any saved playlist from the left to begin playback.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
