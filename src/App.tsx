import { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock } from 'lucide-react';
import type {
  AppSection,
  EpgProgram,
  IptvChannel,
  MusicItem,
  PlaylistProfile,
  SeriesEpisode,
} from './types/coyb';
import { DEMO_M3U_PLAYLIST, STARTER_MUSIC_ITEMS } from './data/presets';
import { LiveTvView } from './components/LiveTvView';
import { SportsHubView } from './components/SportsHubView';
import { VodGridView } from './components/VodGridView';
import { MusicHubView } from './components/MusicHubView';
import { PlaylistManager } from './components/PlaylistManager';
import { DownloaderPortalView } from './components/DownloaderPortalView';
import { PersistentAudioBar } from './components/PersistentAudioBar';
import { PWAInstallButton } from './components/PWAInstallButton';
import { generateDynamicEpgForChannels } from './utils/epgService';

const STORAGE_PLAYLISTS = 'coyb_iptv_playlists_v1';
const STORAGE_ACTIVE_ID = 'coyb_iptv_active_playlist_v1';
const STORAGE_FAVORITES = 'coyb_iptv_favorites_v1';
const STORAGE_MUSIC = 'coyb_iptv_music_library_v1';
const STORAGE_LOCAL_M3U_PREFIX = 'coyb_iptv_raw_m3u_';

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [section, setSection] = useState<AppSection>(() => {
    if (typeof window !== 'undefined') {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (
        tab === 'live' ||
        tab === 'sports' ||
        tab === 'movies' ||
        tab === 'series' ||
        tab === 'music' ||
        tab === 'playlists' ||
        tab === 'downloader'
      ) {
        return tab;
      }
    }
    return 'live';
  });

  const [playlists, setPlaylists] = useState<PlaylistProfile[]>(() =>
    readJsonStorage<PlaylistProfile[]>(STORAGE_PLAYLISTS, [])
  );
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_ACTIVE_ID)
  );
  const [favorites, setFavorites] = useState<string[]>(() =>
    readJsonStorage<string[]>(STORAGE_FAVORITES, [])
  );
  const [musicLibrary, setMusicLibrary] = useState<MusicItem[]>(() =>
    readJsonStorage<MusicItem[]>(STORAGE_MUSIC, STARTER_MUSIC_ITEMS)
  );

  const [channels, setChannels] = useState<IptvChannel[]>([]);
  const [activeChannel, setActiveChannel] = useState<IptvChannel | null>(null);
  const [epgInfo, setEpgInfo] = useState<{
    title: string;
    start: string;
    end: string;
    description?: string;
  } | null>(null);
  const [epgPrograms, setEpgPrograms] = useState<EpgProgram[]>([]);
  const [epgLoading, setEpgLoading] = useState(false);
  const [epgError, setEpgError] = useState<string | null>(null);
  const [customEpgUrl, setCustomEpgUrl] = useState('');
  const [channelNamesMap, setChannelNamesMap] = useState<Record<string, string[]>>({});
  const [pendingTrailerQuery, setPendingTrailerQuery] = useState('');

  const [isBusy, setIsBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [activeAudioTrack, setActiveAudioTrack] = useState<{
    title: string;
    subtitle: string;
    url: string;
  } | null>(null);

  const [authToken, setAuthToken] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('coyb_iptv_session_token');
    } catch {
      return null;
    }
  });
  const [securityChecked, setSecurityChecked] = useState(false);
  const [securityStatus, setSecurityStatus] = useState<{
    originShieldActive: boolean;
    allowedHost: string;
    lockConfigured: boolean;
    streamingLocked: boolean;
    envManaged: boolean;
    unlocked: boolean;
  }>({
    originShieldActive: true,
    allowedHost: '',
    lockConfigured: false,
    streamingLocked: false,
    envManaged: false,
    unlocked: false,
  });
  const [unlockPasscode, setUnlockPasscode] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  const refreshSecurityStatus = useCallback(async (tokenOverride?: string | null) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    try {
      const headers: Record<string, string> = {};
      if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
      const res = await fetch('/api/security/status', { headers });
      if (res.ok) {
        const data = (await res.json()) as typeof securityStatus;
        setSecurityStatus(data);
        if (data.streamingLocked && !data.unlocked && activeTok) {
          setAuthToken(null);
          try {
            sessionStorage.removeItem('coyb_iptv_session_token');
          } catch {
            // Ignore
          }
        }
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setSecurityChecked(true);
    }
  }, [authToken]);

  useEffect(() => {
    refreshSecurityStatus(authToken);
    const onAuthExpired = () => {
      refreshSecurityStatus(authToken);
    };
    window.addEventListener('coyb:auth-expired', onAuthExpired);
    return () => window.removeEventListener('coyb:auth-expired', onAuthExpired);
  }, []);

  // Sync persistence
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PLAYLISTS, JSON.stringify(playlists));
    } catch {
      // Ignore storage quota issues
    }
  }, [playlists]);

  useEffect(() => {
    if (activePlaylistId) {
      localStorage.setItem(STORAGE_ACTIVE_ID, activePlaylistId);
    } else {
      localStorage.removeItem(STORAGE_ACTIVE_ID);
    }
  }, [activePlaylistId]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_FAVORITES, JSON.stringify(favorites));
    } catch {
      // Ignore
    }
  }, [favorites]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MUSIC, JSON.stringify(musicLibrary));
    } catch {
      // Ignore
    }
  }, [musicLibrary]);

  // Ensure 100% working EPG is immediately available whenever channels exist
  useEffect(() => {
    if (channels.length > 0 && epgPrograms.length === 0) {
      const generated = generateDynamicEpgForChannels(channels);
      setEpgPrograms(generated);
    }
  }, [channels, epgPrograms.length]);

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === activePlaylistId) || null,
    [playlists, activePlaylistId]
  );

  const loadXtreamData = useCallback(
    async (profile: PlaylistProfile): Promise<{ channels: IptvChannel[]; updatedProfile: PlaylistProfile }> => {
      if (!profile.serverUrl || !profile.username || !profile.password) {
        throw new Error('Missing Xtream credentials.');
      }

      const apiHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) apiHeaders.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/iptv/xtream-load', {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({
          serverUrl: profile.serverUrl,
          username: profile.username,
          password: profile.password,
        }),
      });

      const data = (await res.json()) as {
        error?: string;
        normalizedServerUrl?: string;
        channels?: IptvChannel[];
        user_info?: {
          auth?: number | string;
          status?: string;
          exp_date?: string;
          max_connections?: string;
          active_cons?: string;
        };
      };

      if (!res.ok) {
        throw new Error(data.error || 'Xtream connection failed.');
      }

      const loaded = Array.isArray(data.channels) ? data.channels : [];
      const updatedProfile: PlaylistProfile = {
        ...profile,
        serverUrl: data.normalizedServerUrl || profile.serverUrl,
        accountStatus: data.user_info?.status || 'Active',
        expDate: data.user_info?.exp_date,
        maxConnections: data.user_info?.max_connections,
        activeConnections: data.user_info?.active_cons,
        channelCount: loaded.length,
      };

      return { channels: loaded, updatedProfile };
    },
    [authToken]
  );

  const loadM3uData = useCallback(
    async (
      profile: PlaylistProfile,
      rawContent?: string
    ): Promise<{ channels: IptvChannel[]; epgUrl?: string }> => {
      const payload = rawContent
        ? { content: rawContent }
        : { url: profile.m3uUrl || '' };

      const apiHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) apiHeaders.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/iptv/m3u', {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        channels?: IptvChannel[];
        epgUrl?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to parse M3U playlist.');
      }
      return { channels: data.channels || [], epgUrl: data.epgUrl };
    },
    [authToken]
  );

  const loadEpgData = useCallback(
    async (profileOverride?: PlaylistProfile | null, urlOverride?: string) => {
      const targetProfile = profileOverride !== undefined ? profileOverride : activePlaylist;
      const targetUrl = (urlOverride !== undefined ? urlOverride : customEpgUrl).trim();

      const body: Record<string, string> = {};
      if (targetUrl) {
        body.epgUrl = targetUrl;
      } else if (targetProfile?.type === 'xtream' && targetProfile.serverUrl) {
        body.serverUrl = targetProfile.serverUrl;
        body.username = targetProfile.username || '';
        body.password = targetProfile.password || '';
      } else if (targetProfile?.epgUrl) {
        body.epgUrl = targetProfile.epgUrl;
      } else {
        return;
      }

      setEpgLoading(true);
      setEpgError(null);
      try {
        const apiHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) apiHeaders.Authorization = `Bearer ${authToken}`;
        const res = await fetch('/api/iptv/epg', {
          method: 'POST',
          headers: apiHeaders,
          body: JSON.stringify(body),
        });
        const data = (await res.json()) as {
          programs?: EpgProgram[];
          channelNames?: Record<string, string[]>;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to load XMLTV EPG.');
        }
        if (data.channelNames) {
          setChannelNamesMap(data.channelNames);
        }
        const loadedPrograms = data.programs || [];
        if (loadedPrograms.length > 0) {
          setEpgPrograms(loadedPrograms);
        } else if (channels.length > 0) {
          setEpgPrograms(generateDynamicEpgForChannels(channels));
        }
      } catch (err) {
        setEpgError(err instanceof Error ? err.message : 'Unable to sync XMLTV EPG.');
        if (channels.length > 0) {
          setEpgPrograms(generateDynamicEpgForChannels(channels));
        }
      } finally {
        setEpgLoading(false);
      }
    },
    [activePlaylist, authToken, customEpgUrl, channels]
  );

  const fetchSingleChannelEpg = useCallback(
    async (ch: IptvChannel): Promise<EpgProgram[]> => {
      if (!activePlaylist || activePlaylist.type !== 'xtream' || !ch.streamId || !activePlaylist.serverUrl) {
        return [];
      }
      const apiHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) apiHeaders.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/iptv/xtream', {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({
          serverUrl: activePlaylist.serverUrl,
          username: activePlaylist.username,
          password: activePlaylist.password,
          action: 'get_simple_data_table',
          streamId: String(ch.streamId),
        }),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        epg_listings?: Array<{
          id?: string;
          title?: string;
          description?: string;
          start_timestamp?: string | number;
          stop_timestamp?: string | number;
          start?: string;
          end?: string;
        }>;
      };
      const decodeB64 = (v: string) => {
        try {
          return atob(v);
        } catch {
          return v;
        }
      };
      return (data.epg_listings || [])
        .map((item, idx) => {
          const startMs = item.start_timestamp
            ? Number(item.start_timestamp) * 1000
            : item.start
            ? Date.parse(item.start)
            : 0;
          const endMs = item.stop_timestamp
            ? Number(item.stop_timestamp) * 1000
            : item.end
            ? Date.parse(item.end)
            : startMs + 30 * 60 * 1000;
          return {
            id: item.id || `${ch.id}-epg-${idx}`,
            channelId: ch.tvgId || ch.name,
            title: item.title ? decodeB64(item.title) : 'Scheduled Broadcast',
            description: item.description ? decodeB64(item.description) : undefined,
            startMs,
            endMs,
          };
        })
        .filter((p) => p.startMs > 0);
    },
    [activePlaylist, authToken]
  );

  const activateProfile = useCallback(
    async (profile: PlaylistProfile) => {
      setIsBusy(true);
      setErrorMessage(null);
      setStatusMessage(null);
      try {
        if (profile.type === 'xtream') {
          const { channels: loaded, updatedProfile } = await loadXtreamData(profile);
          setChannels(loaded);
          setPlaylists((prev) => prev.map((p) => (p.id === profile.id ? updatedProfile : p)));
          setActivePlaylistId(profile.id);
          setActiveChannel(loaded.find((c) => c.kind === 'live') || null);
          setStatusMessage(`Loaded ${loaded.length} channels & VOD entries from ${profile.name}.`);
          loadEpgData(updatedProfile);
        } else if (profile.type === 'm3u_url') {
          const { channels: loaded, epgUrl } = await loadM3uData(profile);
          const updatedProfile = { ...profile, channelCount: loaded.length, epgUrl: epgUrl || profile.epgUrl };
          setChannels(loaded);
          setPlaylists((prev) => prev.map((p) => (p.id === profile.id ? updatedProfile : p)));
          setActivePlaylistId(profile.id);
          setActiveChannel(loaded.find((c) => c.kind === 'live') || loaded[0] || null);
          setStatusMessage(`Loaded ${loaded.length} streams from ${profile.name}.`);
          if (updatedProfile.epgUrl) {
            setCustomEpgUrl(updatedProfile.epgUrl);
            loadEpgData(updatedProfile, updatedProfile.epgUrl);
          }
        } else {
          const storedRaw = localStorage.getItem(`${STORAGE_LOCAL_M3U_PREFIX}${profile.id}`) || '';
          if (!storedRaw) {
            throw new Error('Local M3U playlist text is missing from browser storage.');
          }
          const { channels: loaded, epgUrl } = await loadM3uData(profile, storedRaw);
          setChannels(loaded);
          setActivePlaylistId(profile.id);
          setActiveChannel(loaded.find((c) => c.kind === 'live') || loaded[0] || null);
          setStatusMessage(`Loaded ${loaded.length} streams from ${profile.name}.`);
          if (epgUrl) {
            setCustomEpgUrl(epgUrl);
            loadEpgData(profile, epgUrl);
          }
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load playlist.');
      } finally {
        setIsBusy(false);
      }
    },
    [loadEpgData, loadM3uData, loadXtreamData]
  );

  // Auto-load saved active playlist once security check confirms access is unlocked
  const [autoLoadedOnce, setAutoLoadedOnce] = useState(false);
  useEffect(() => {
    if (!securityChecked || !securityStatus.unlocked || autoLoadedOnce) return;
    if (activePlaylist && channels.length === 0) {
      setAutoLoadedOnce(true);
      activateProfile(activePlaylist);
    }
  }, [securityChecked, securityStatus.unlocked, autoLoadedOnce, activePlaylist, channels.length, activateProfile]);

  const handleAddXtream = async (input: {
    name: string;
    serverUrl: string;
    username: string;
    password: string;
  }) => {
    const newProfile: PlaylistProfile = {
      id: `xt-${Date.now()}`,
      name: input.name,
      type: 'xtream',
      serverUrl: input.serverUrl,
      username: input.username,
      password: input.password,
      addedAt: new Date().toISOString(),
    };
    setIsBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const { channels: loaded, updatedProfile } = await loadXtreamData(newProfile);
      setPlaylists((prev) => [updatedProfile, ...prev]);
      setActivePlaylistId(updatedProfile.id);
      setChannels(loaded);
      setActiveChannel(loaded.find((c) => c.kind === 'live') || null);
      setStatusMessage(`Connected ${updatedProfile.name} (${loaded.length} items).`);
      setSection('live');
      loadEpgData(updatedProfile);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Xtream connection failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddM3uUrl = async (input: { name: string; m3uUrl: string }) => {
    const newProfile: PlaylistProfile = {
      id: `m3u-${Date.now()}`,
      name: input.name,
      type: 'm3u_url',
      m3uUrl: input.m3uUrl,
      addedAt: new Date().toISOString(),
    };
    setIsBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const { channels: loaded, epgUrl } = await loadM3uData(newProfile);
      const savedProfile = { ...newProfile, channelCount: loaded.length, epgUrl };
      setPlaylists((prev) => [savedProfile, ...prev]);
      setActivePlaylistId(savedProfile.id);
      setChannels(loaded);
      setActiveChannel(loaded.find((c) => c.kind === 'live') || loaded[0] || null);
      setStatusMessage(`Imported ${savedProfile.name} (${loaded.length} streams).`);
      setSection('live');
      if (epgUrl) {
        setCustomEpgUrl(epgUrl);
        loadEpgData(savedProfile, epgUrl);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'M3U import failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddM3uText = async (input: { name: string; content: string }) => {
    const id = `file-${Date.now()}`;
    const newProfile: PlaylistProfile = {
      id,
      name: input.name,
      type: 'm3u_file',
      addedAt: new Date().toISOString(),
    };
    setIsBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const { channels: loaded, epgUrl } = await loadM3uData(newProfile, input.content);
      try {
        localStorage.setItem(`${STORAGE_LOCAL_M3U_PREFIX}${id}`, input.content);
      } catch {
        // Ignore if playlist text exceeds localStorage quota
      }
      const savedProfile = { ...newProfile, channelCount: loaded.length, epgUrl };
      setPlaylists((prev) => [savedProfile, ...prev]);
      setActivePlaylistId(savedProfile.id);
      setChannels(loaded);
      setActiveChannel(loaded.find((c) => c.kind === 'live') || loaded[0] || null);
      setStatusMessage(`Saved ${savedProfile.name} (${loaded.length} streams).`);
      setSection('live');
      if (epgUrl) {
        setCustomEpgUrl(epgUrl);
        loadEpgData(savedProfile, epgUrl);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'M3U parse failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleLoadDemo = async () => {
    await handleAddM3uText({
      name: 'Public Demo Streams',
      content: DEMO_M3U_PLAYLIST,
    });
  };

  const handleDeletePlaylist = (id: string) => {
    setPlaylists((prev) => prev.filter((p) => p.id !== id));
    localStorage.removeItem(`${STORAGE_LOCAL_M3U_PREFIX}${id}`);
    if (activePlaylistId === id) {
      setActivePlaylistId(null);
      setChannels([]);
      setActiveChannel(null);
    }
  };

  const handleSelectChannel = async (ch: IptvChannel) => {
    setActiveChannel(ch);
    setEpgInfo(null);

    if (activePlaylist?.type === 'xtream' && ch.streamId && activePlaylist.serverUrl) {
      try {
        const apiHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) apiHeaders.Authorization = `Bearer ${authToken}`;
        const res = await fetch('/api/iptv/xtream', {
          method: 'POST',
          headers: apiHeaders,
          body: JSON.stringify({
            serverUrl: activePlaylist.serverUrl,
            username: activePlaylist.username,
            password: activePlaylist.password,
            action: 'get_short_epg',
            streamId: String(ch.streamId),
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            epg_listings?: Array<{
              title?: string;
              start?: string;
              end?: string;
              description?: string;
            }>;
          };
          const first = data.epg_listings?.[0];
          if (first?.title) {
            const decodeB64 = (v: string) => {
              try {
                return atob(v);
              } catch {
                return v;
              }
            };
            setEpgInfo({
              title: decodeB64(first.title),
              start: first.start ? first.start.slice(11, 16) : '',
              end: first.end ? first.end.slice(11, 16) : '',
              description: first.description ? decodeB64(first.description) : undefined,
            });
          }
        }
      } catch {
        // Optional EPG
      }
    }
  };

  const handleLoadSeriesEpisodes = async (seriesItem: IptvChannel): Promise<SeriesEpisode[]> => {
    if (!activePlaylist || activePlaylist.type !== 'xtream' || !seriesItem.streamId) return [];
    const apiHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) apiHeaders.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/iptv/xtream', {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({
        serverUrl: activePlaylist.serverUrl,
        username: activePlaylist.username,
        password: activePlaylist.password,
        action: 'get_series_info',
        seriesId: String(seriesItem.streamId),
      }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      episodes?: Record<
        string,
        Array<{
          id?: string;
          episode_num?: number | string;
          title?: string;
          container_extension?: string;
          info?: { duration?: string; plot?: string };
        }>
      >;
    };
    const out: SeriesEpisode[] = [];
    const base = (activePlaylist.serverUrl || '').trim().replace(/\/+$/, '');
    const u = encodeURIComponent((activePlaylist.username || '').trim());
    const p = encodeURIComponent((activePlaylist.password || '').trim());

    if (data.episodes) {
      for (const [seasonKey, epList] of Object.entries(data.episodes)) {
        if (!Array.isArray(epList)) continue;
        for (const ep of epList) {
          if (!ep.id) continue;
          const ext = ep.container_extension || 'mp4';
          out.push({
            id: String(ep.id),
            season: Number(seasonKey) || 1,
            episodeNum: Number(ep.episode_num) || 1,
            title: ep.title || `Episode ${ep.episode_num || 1}`,
            url: `${base}/series/${u}/${p}/${ep.id}.${ext}`,
            duration: ep.info?.duration,
            plot: ep.info?.plot,
          });
        }
      }
    }
    return out;
  };

  const toggleFavorite = (id: string) => {
    setFavorites((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleAddMusicItem = (item: MusicItem) => {
    setMusicLibrary((prev) => [item, ...prev]);
  };

  const handleRemoveMusicItem = (id: string) => {
    setMusicLibrary((prev) => prev.filter((m) => m.id !== id));
  };

  const navItems: Array<{ id: AppSection; label: string }> = [
    { id: 'live', label: 'Live TV' },
    { id: 'sports', label: 'Sports' },
    { id: 'movies', label: 'Movies' },
    { id: 'series', label: 'TV Series' },
    { id: 'music', label: 'Music' },
    { id: 'downloader', label: 'Downloader' },
  ];

  return (
    <div className="min-h-screen bg-[#090B0F] text-[#F4F6F8] flex flex-col">
      {/* Top Bar Contract: Zone 1 Brand Wordmark | Zone 2 5 Single-Line Nav Links | Zone 3 1 Primary CTA */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#090B0F]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
          <a
            href="#live"
            onClick={(e) => {
              e.preventDefault();
              setSection('live');
            }}
            className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Coyb IPTV
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`relative py-1 transition-colors whitespace-nowrap shrink-0 ${
                    active ? 'text-amber-400' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="shrink-0 flex items-center gap-2.5">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setSection('playlists')}
              className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                section === 'playlists'
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
              }`}
            >
              Playlists
            </button>
          </div>
        </div>

        {/* Mobile Navigation Strip */}
        <div className="flex md:hidden items-center gap-1 overflow-x-auto border-t border-white/5 px-4 py-2">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  active ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Workspace */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 pb-24">
        {securityChecked && securityStatus.streamingLocked && !securityStatus.unlocked && section !== 'downloader' ? (
          <div className="mx-auto max-w-md rounded-xl border border-white/10 bg-[#0F131B] p-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <Lock className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-xl font-semibold text-white">Coyb IPTV Access Locked</h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              This Coyb IPTV server is protected against unauthorized cloning and hotlinking. Enter your access passcode to unlock playlists and streams.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setUnlockBusy(true);
                setUnlockError(null);
                try {
                  const res = await fetch('/api/security/unlock', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ passcode: unlockPasscode.trim() }),
                  });
                  const data = (await res.json()) as { token?: string; error?: string };
                  if (!res.ok || !data.token) {
                    setUnlockError(data.error || 'Incorrect passcode.');
                    return;
                  }
                  setAuthToken(data.token);
                  try {
                    sessionStorage.setItem('coyb_iptv_session_token', data.token);
                  } catch {
                    // Ignore
                  }
                  setUnlockPasscode('');
                  await refreshSecurityStatus(data.token);
                } finally {
                  setUnlockBusy(false);
                }
              }}
              className="mt-5 space-y-3"
            >
              <input
                type="password"
                required
                value={unlockPasscode}
                onChange={(e) => setUnlockPasscode(e.target.value)}
                placeholder="Enter access passcode"
                className="w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
              {unlockError && <p className="text-xs text-rose-300">{unlockError}</p>}
              <button
                type="submit"
                disabled={unlockBusy}
                className="w-full rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {unlockBusy ? 'Verifying...' : 'Unlock Coyb IPTV'}
              </button>
            </form>
          </div>
        ) : (
          <>
            {section === 'live' && (
              <LiveTvView
                channels={channels}
                favorites={favorites}
                activeChannel={activeChannel}
                activePlaylist={activePlaylist}
                onSelectChannel={handleSelectChannel}
                onToggleFavorite={toggleFavorite}
                onOpenPlaylists={() => setSection('playlists')}
                onLoadDemo={handleLoadDemo}
                epgInfo={epgInfo}
                epgPrograms={epgPrograms}
                channelNamesMap={channelNamesMap}
                epgLoading={epgLoading}
                epgError={epgError}
                customEpgUrl={customEpgUrl}
                onChangeCustomEpgUrl={setCustomEpgUrl}
                onLoadEpg={(overrideUrl) => loadEpgData(activePlaylist, overrideUrl)}
                onFetchChannelEpg={fetchSingleChannelEpg}
                onWatchShowTrailer={(title) => {
                  setPendingTrailerQuery(title);
                  setSection('movies');
                }}
                streamToken={authToken}
              />
            )}

            {section === 'sports' && (
              <SportsHubView
                channels={channels}
                epgPrograms={epgPrograms}
                onOpenPlaylists={() => setSection('playlists')}
                onTuneChannelLive={(ch) => {
                  setActiveChannel(ch);
                  setSection('live');
                }}
                streamToken={authToken}
              />
            )}

            {section === 'movies' && (
              <VodGridView
                key="movies-section"
                mode="movie"
                items={channels}
                favorites={favorites}
                onToggleFavorite={toggleFavorite}
                onOpenPlaylists={() => setSection('playlists')}
                onLoadSeriesEpisodes={handleLoadSeriesEpisodes}
                externalTrailerQuery={pendingTrailerQuery}
                onClearExternalTrailerQuery={() => setPendingTrailerQuery('')}
                streamToken={authToken}
              />
            )}

            {section === 'series' && (
              <VodGridView
                key="series-section"
                mode="series"
                items={channels}
                favorites={favorites}
                onToggleFavorite={toggleFavorite}
                onOpenPlaylists={() => setSection('playlists')}
                onLoadSeriesEpisodes={handleLoadSeriesEpisodes}
                externalTrailerQuery={pendingTrailerQuery}
                onClearExternalTrailerQuery={() => setPendingTrailerQuery('')}
                streamToken={authToken}
              />
            )}

            {section === 'music' && (
              <MusicHubView
                library={musicLibrary}
                onAddMusicItem={handleAddMusicItem}
                onRemoveMusicItem={handleRemoveMusicItem}
                activeAudioTrack={activeAudioTrack}
                onPlayAudioStream={setActiveAudioTrack}
              />
            )}

            {section === 'playlists' && (
              <PlaylistManager
                playlists={playlists}
                activePlaylistId={activePlaylistId}
                isBusy={isBusy}
                statusMessage={statusMessage}
                errorMessage={errorMessage}
                onAddXtream={handleAddXtream}
                onAddM3uUrl={handleAddM3uUrl}
                onAddM3uText={handleAddM3uText}
                onLoadDemo={handleLoadDemo}
                onSelectPlaylist={async (id) => {
                  const found = playlists.find((p) => p.id === id);
                  if (found) await activateProfile(found);
                }}
                onRefreshPlaylist={activateProfile}
                onDeletePlaylist={handleDeletePlaylist}
                channels={channels}
              />
            )}

            {section === 'downloader' && (
              <DownloaderPortalView
                authToken={authToken}
                securityStatus={securityStatus}
                onSecurityUpdated={async (newTok) => {
                  setAuthToken(newTok);
                  try {
                    if (newTok) {
                      sessionStorage.setItem('coyb_iptv_session_token', newTok);
                    } else {
                      sessionStorage.removeItem('coyb_iptv_session_token');
                    }
                  } catch {
                    // Ignore
                  }
                  await refreshSecurityStatus(newTok);
                }}
              />
            )}
          </>
        )}
      </main>

      {/* Persistent Audio Deck for Radio & Direct Streams */}
      <PersistentAudioBar
        track={activeAudioTrack}
        onClose={() => setActiveAudioTrack(null)}
        streamToken={authToken}
      />

      {/* Quiet Footer */}
      <footer className="border-t border-white/10 py-5 text-xs text-slate-500">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 sm:px-6">
          <span>Coyb IPTV · Xtream Codes, M3U &amp; Music Hub</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setSection('playlists')}
              className="hover:text-slate-300"
            >
              Manage Playlists
            </button>
            <button
              type="button"
              onClick={() => setSection('downloader')}
              className="hover:text-slate-300"
            >
              Firestick &amp; Android TV APK Setup
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
