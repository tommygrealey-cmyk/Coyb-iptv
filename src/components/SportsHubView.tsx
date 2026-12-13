import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clapperboard,
  Flame,
  Globe,
  Play,
  Radio,
  RefreshCw,
  Search,
  Shield,
  Trophy,
  Tv,
} from 'lucide-react';
import type { EpgProgram, IptvChannel, TrailerResult } from '../types/coyb';
import { cleanChannelName, normalizeKey } from '../utils/epgService';
import { HlsVideoPlayer } from './HlsVideoPlayer';

interface WatchChannelGroup {
  region: string;
  channels: string[];
}

interface SportsEventItem {
  id: string;
  sport: 'football' | 'boxing';
  league: string;
  title: string;
  homeTeam?: string;
  awayTeam?: string;
  homeScore?: string;
  awayScore?: string;
  homeLogo?: string;
  awayLogo?: string;
  status: 'live' | 'upcoming' | 'final';
  statusText: string;
  startIso: string;
  venue?: string;
  broadcast?: string;
  watchChannels?: WatchChannelGroup[];
  poster?: string;
}

interface SportsHubViewProps {
  channels: IptvChannel[];
  epgPrograms?: EpgProgram[];
  onOpenPlaylists: () => void;
  onTuneChannelLive?: (channel: IptvChannel) => void;
  streamToken?: string | null;
}

const SPORTS_KEYWORDS = [
  'sport',
  'football',
  'soccer',
  'premier',
  'epl',
  'champions',
  'laliga',
  'la liga',
  'serie a',
  'bundesliga',
  'boxing',
  'box',
  'ppv',
  'fight',
  'ufc',
  'dazn',
  'sky sports',
  'tnt sports',
  'bt sport',
  'bein',
  'espn',
  'arena',
  'match',
];

function formatEventDateTime(iso: string): string {
  if (!iso) return 'Schedule TBA';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Schedule TBA';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SportsHubView({
  channels,
  epgPrograms = [],
  onOpenPlaylists,
  onTuneChannelLive,
  streamToken = null,
}: SportsHubViewProps) {
  const [sportTab, setSportTab] = useState<'all' | 'football' | 'boxing'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'live' | 'upcoming' | 'final'>('all');
  const [leagueFilter, setLeagueFilter] = useState<string>('ALL');
  const [eventSearch, setEventSearch] = useState<string>('');

  const [footballEvents, setFootballEvents] = useState<SportsEventItem[]>([]);
  const [boxingEvents, setBoxingEvents] = useState<SportsEventItem[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);

  const [channelSearch, setChannelSearch] = useState('');
  const [showAllChannels, setShowAllChannels] = useState(false);
  const [activeChannel, setActiveChannel] = useState<IptvChannel | null>(null);
  const [activeTrailer, setActiveTrailer] = useState<TrailerResult | null>(null);
  const [loadingTrailer, setLoadingTrailer] = useState(false);
  const [failedLogos, setFailedLogos] = useState<Record<string, boolean>>({});

  const fetchSportsEvents = async () => {
    setLoadingEvents(true);
    setEventsError(null);
    try {
      const res = await fetch('/api/sports/events');
      const data = (await res.json()) as {
        football?: SportsEventItem[];
        boxing?: SportsEventItem[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load sports schedule.');
      }
      setFootballEvents(data.football || []);
      setBoxingEvents(data.boxing || []);
    } catch (err) {
      setEventsError(err instanceof Error ? err.message : 'Unable to load sports events.');
    } finally {
      setLoadingEvents(false);
    }
  };

  useEffect(() => {
    fetchSportsEvents();
  }, []);

  const allEvents = useMemo(() => {
    return [...footballEvents, ...boxingEvents].sort((a, b) => {
      // Prioritize LIVE first
      if (a.status === 'live' && b.status !== 'live') return -1;
      if (b.status === 'live' && a.status !== 'live') return 1;
      // Then by date
      const ta = a.startIso ? Date.parse(a.startIso) : 0;
      const tb = b.startIso ? Date.parse(b.startIso) : 0;
      return ta - tb;
    });
  }, [footballEvents, boxingEvents]);

  const livePlaylistChannels = useMemo(
    () => channels.filter((c) => c.kind === 'live'),
    [channels]
  );

  const availableLeagues = useMemo(() => {
    const set = new Set<string>();
    const pool = sportTab === 'boxing' ? boxingEvents : sportTab === 'football' ? footballEvents : allEvents;
    for (const ev of pool) {
      if (ev.league) set.add(ev.league);
    }
    return Array.from(set);
  }, [sportTab, allEvents, footballEvents, boxingEvents]);

  const counts = useMemo(() => {
    const pool =
      sportTab === 'football' ? footballEvents : sportTab === 'boxing' ? boxingEvents : allEvents;
    return {
      all: pool.length,
      live: pool.filter((e) => e.status === 'live').length,
      upcoming: pool.filter((e) => e.status === 'upcoming').length,
      final: pool.filter((e) => e.status === 'final').length,
    };
  }, [sportTab, allEvents, footballEvents, boxingEvents]);

  const filteredEvents = useMemo(() => {
    let pool =
      sportTab === 'football' ? footballEvents : sportTab === 'boxing' ? boxingEvents : allEvents;

    if (statusFilter !== 'all') {
      pool = pool.filter((ev) => ev.status === statusFilter);
    }

    if (leagueFilter !== 'ALL') {
      pool = pool.filter((ev) => ev.league === leagueFilter);
    }

    const q = eventSearch.trim().toLowerCase();
    if (q) {
      pool = pool.filter((ev) => {
        return (
          ev.title.toLowerCase().includes(q) ||
          (ev.homeTeam && ev.homeTeam.toLowerCase().includes(q)) ||
          (ev.awayTeam && ev.awayTeam.toLowerCase().includes(q)) ||
          ev.league.toLowerCase().includes(q) ||
          (ev.venue && ev.venue.toLowerCase().includes(q)) ||
          (ev.broadcast && ev.broadcast.toLowerCase().includes(q))
        );
      });
    }

    return pool;
  }, [sportTab, statusFilter, leagueFilter, eventSearch, allEvents, footballEvents, boxingEvents]);

  const sportsChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();

    const matchedSports = livePlaylistChannels.filter((ch) => {
      const hay = `${ch.name} ${ch.group}`.toLowerCase();
      if (sportTab === 'boxing') {
        return (
          hay.includes('box') ||
          hay.includes('ppv') ||
          hay.includes('fight') ||
          hay.includes('dazn') ||
          hay.includes('sky') ||
          hay.includes('tnt') ||
          hay.includes('sport')
        );
      }
      return SPORTS_KEYWORDS.some((kw) => hay.includes(kw));
    });

    const pool = showAllChannels || matchedSports.length === 0 ? livePlaylistChannels : matchedSports;
    if (!q) return pool.slice(0, 120);
    return livePlaylistChannels
      .filter((ch) => ch.name.toLowerCase().includes(q) || ch.group.toLowerCase().includes(q))
      .slice(0, 120);
  }, [livePlaylistChannels, sportTab, channelSearch, showAllChannels]);

  // Enhanced Matcher between Event and User Playlist Channels
  const findEventPlaylistMatches = (
    ev: SportsEventItem
  ): Array<{ channel: IptvChannel; viaEpg: boolean; matchReason: string }> => {
    if (livePlaylistChannels.length === 0) return [];
    const results: Array<{ channel: IptvChannel; viaEpg: boolean; matchReason: string }> = [];
    const seenIds = new Set<string>();

    // 1. Check EPG program titles for team/boxer names
    const participantTokens = [
      ev.homeTeam,
      ev.awayTeam,
      ...ev.title.split(/\s+vs\.?\s+/i),
    ]
      .filter(Boolean)
      .map((s) => String(s).trim().toLowerCase())
      .filter((s) => s.length >= 4);

    if (epgPrograms.length > 0 && participantTokens.length > 0) {
      const nowMs = Date.now();
      const matchingEpgChannelIds = new Map<string, string>();
      for (const prog of epgPrograms) {
        if (prog.endMs < nowMs - 2 * 60 * 60 * 1000) continue;
        const t = prog.title.toLowerCase();
        for (const tok of participantTokens) {
          if (t.includes(tok)) {
            matchingEpgChannelIds.set(normalizeKey(prog.channelId), prog.title);
            break;
          }
        }
      }
      if (matchingEpgChannelIds.size > 0) {
        for (const ch of livePlaylistChannels) {
          const idKey = normalizeKey(ch.tvgId || '');
          const nameKey = normalizeKey(ch.name);
          const cleanKey = normalizeKey(cleanChannelName(ch.name));

          const reason =
            (idKey && matchingEpgChannelIds.get(idKey)) ||
            matchingEpgChannelIds.get(nameKey) ||
            matchingEpgChannelIds.get(cleanKey);

          if (reason) {
            if (!seenIds.has(ch.id)) {
              seenIds.add(ch.id);
              results.push({ channel: ch, viaEpg: true, matchReason: `EPG: ${reason}` });
            }
          }
          if (results.length >= 4) return results;
        }
      }
    }

    // 2. Match against official TV broadcast networks (Sky Sports, TNT Sports, DAZN, Peacock, NBC, ESPN, etc.)
    const networkNames = (ev.watchChannels || []).flatMap((g) => g.channels);
    const expandedTokens: Array<{ token: string; label: string }> = [];

    for (const raw of networkNames) {
      const clean = raw.toLowerCase().replace(/\s*\(.*?\)\s*/g, '').trim();
      if (!clean) continue;
      expandedTokens.push({ token: clean, label: raw });
      if (clean.includes('sky sports')) {
        expandedTokens.push({ token: 'sky sports', label: 'Sky Sports' });
        expandedTokens.push({ token: 'sky sp', label: 'Sky Sports' });
      }
      if (clean.includes('tnt sports')) {
        expandedTokens.push({ token: 'tnt sports', label: 'TNT Sports' });
        expandedTokens.push({ token: 'bt sport', label: 'BT Sport' });
      }
      if (clean.includes('dazn')) {
        expandedTokens.push({ token: 'dazn', label: 'DAZN' });
      }
      if (clean.includes('bein')) {
        expandedTokens.push({ token: 'bein', label: 'beIN Sports' });
      }
      if (clean.includes('espn')) {
        expandedTokens.push({ token: 'espn', label: 'ESPN' });
      }
      if (clean.includes('premier sports')) {
        expandedTokens.push({ token: 'premier sports', label: 'Premier Sports' });
      }
      if (clean.includes('box office')) {
        expandedTokens.push({ token: 'box office', label: 'Box Office' });
        expandedTokens.push({ token: 'ppv', label: 'PPV' });
      }
      if (clean.includes('peacock')) {
        expandedTokens.push({ token: 'peacock', label: 'Peacock' });
        expandedTokens.push({ token: 'nbc', label: 'NBC' });
      }
      if (clean.includes('paramount')) {
        expandedTokens.push({ token: 'cbs', label: 'CBS Sports' });
      }
    }

    for (const item of expandedTokens) {
      for (const ch of livePlaylistChannels) {
        if (seenIds.has(ch.id)) continue;
        const hay = `${ch.name} ${ch.group}`.toLowerCase();
        if (hay.includes(item.token)) {
          seenIds.add(ch.id);
          results.push({ channel: ch, viaEpg: false, matchReason: item.label });
          if (results.length >= 4) return results;
        }
      }
    }

    return results;
  };

  const handleTune = (channel: IptvChannel) => {
    setActiveTrailer(null);
    setActiveChannel(channel);
    if (onTuneChannelLive) {
      // Optional callback if user wants full screen tune
    }
  };

  const handleWatchPreview = async (eventTitle: string, sport: 'football' | 'boxing') => {
    setActiveChannel(null);
    setLoadingTrailer(true);
    try {
      const suffix = sport === 'boxing' ? 'fight promo trailer highlights' : 'match preview highlights';
      const res = await fetch(
        `/api/media/trailer-search?q=${encodeURIComponent(`${eventTitle} ${suffix}`)}`
      );
      if (res.ok) {
        const data = (await res.json()) as { trailers?: TrailerResult[] };
        if (data.trailers?.[0]) {
          setActiveTrailer(data.trailers[0]);
        }
      }
    } finally {
      setLoadingTrailer(false);
    }
  };

  const heroImage =
    sportTab === 'boxing'
      ? '/src/assets/images/coyb_sports_boxing_1797120551477.jpg'
      : '/src/assets/images/coyb_sports_football_1797120551048.jpg';

  return (
    <div className="space-y-8">
      {/* Sports Arena Header Banner */}
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0F131B]">
        <div className="relative min-h-[220px]">
          <img
            src={heroImage}
            alt="Sports Broadcast Stadium"
            referrerPolicy="no-referrer"
            className="h-60 w-full object-cover opacity-45"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0F131B] via-[#0F131B]/70 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-4 p-6 md:flex-row md:items-end md:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-400 border border-amber-500/30">
                  <Flame className="h-3 w-3" />
                  <span>Sports Match Center</span>
                </span>
                {counts.live > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-rose-300 border border-rose-500/30 animate-pulse">
                    <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                    <span>{counts.live} Live Now</span>
                  </span>
                )}
              </div>
              <h2 className="text-2xl font-bold tracking-tight text-white md:text-3xl">
                Live &amp; Upcoming Sports — Boxing &amp; Football
              </h2>
              <p className="max-w-2xl text-xs text-slate-300">
                Browse real-time football fixtures, championship boxing cards, and see exactly what TV networks and IPTV channels you can watch each event on.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Sport Selector: All / Football / Boxing */}
              <div className="flex items-center gap-1 rounded-lg border border-white/15 bg-[#090B0F]/90 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setSportTab('all');
                    setLeagueFilter('ALL');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    sportTab === 'all'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Trophy className="h-3.5 w-3.5" />
                  <span>All ({allEvents.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSportTab('football');
                    setLeagueFilter('ALL');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    sportTab === 'football'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <span>Football ({footballEvents.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSportTab('boxing');
                    setLeagueFilter('ALL');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    sportTab === 'boxing'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Shield className="h-3.5 w-3.5" />
                  <span>Boxing ({boxingEvents.length})</span>
                </button>
              </div>

              <button
                type="button"
                onClick={fetchSportsEvents}
                disabled={loadingEvents}
                title="Refresh fixtures and TV networks"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-[#090B0F]/90 text-slate-200 hover:bg-white/10"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingEvents ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Video Player or Match Preview Trailer Stage */}
      {(activeChannel || activeTrailer || loadingTrailer) && (
        <div className="space-y-3">
          {activeChannel ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-[#0F131B] px-4 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-mono-nums font-semibold text-amber-400">
                    CH {String(activeChannel.num).padStart(3, '0')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-white">{activeChannel.name}</span>
                  <span className="text-slate-400">({activeChannel.group})</span>
                </div>
                <div className="flex items-center gap-3">
                  {onTuneChannelLive && (
                    <button
                      type="button"
                      onClick={() => onTuneChannelLive(activeChannel)}
                      className="text-amber-400 hover:underline"
                    >
                      Open in Live TV Player &rarr;
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveChannel(null)}
                    className="text-slate-400 hover:text-white"
                  >
                    Close Stream
                  </button>
                </div>
              </div>
              <HlsVideoPlayer
                channel={activeChannel}
                onClose={() => setActiveChannel(null)}
                streamToken={streamToken}
              />
            </div>
          ) : loadingTrailer ? (
            <div className="flex aspect-video w-full items-center justify-center rounded-xl border border-white/10 bg-[#0F131B] text-sm text-slate-300">
              Loading match preview highlights...
            </div>
          ) : activeTrailer ? (
            <div className="rounded-xl border border-white/10 bg-[#0F131B] p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-amber-400">Highlight &amp; Promo Preview</p>
                  <h3 className="truncate text-base font-semibold text-white">{activeTrailer.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTrailer(null)}
                  className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 whitespace-nowrap"
                >
                  Close Preview
                </button>
              </div>
              <div className="aspect-video w-full overflow-hidden rounded-xl bg-black">
                <iframe
                  title={activeTrailer.title}
                  src={activeTrailer.embedUrl}
                  width="100%"
                  height="100%"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                  allowFullScreen
                  className="h-full w-full border-0"
                />
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Filter & Search Bar: Live / Upcoming / Final + Search Box + Leagues */}
      <div className="rounded-xl border border-white/10 bg-[#0F131B] p-4 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Status Tabs: Live / Upcoming / Final */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                statusFilter === 'all'
                  ? 'bg-amber-500 text-slate-950'
                  : 'border border-white/10 bg-[#090B0F] text-slate-300 hover:text-white'
              }`}
            >
              All Events ({counts.all})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('live')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                statusFilter === 'live'
                  ? 'bg-rose-500 text-white font-bold'
                  : counts.live > 0
                  ? 'border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                  : 'border border-white/10 bg-[#090B0F] text-slate-400 hover:text-white'
              }`}
            >
              <Radio className="h-3 w-3" />
              <span>Live Now ({counts.live})</span>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('upcoming')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                statusFilter === 'upcoming'
                  ? 'bg-amber-500 text-slate-950'
                  : 'border border-white/10 bg-[#090B0F] text-slate-300 hover:text-white'
              }`}
            >
              <Calendar className="h-3 w-3" />
              <span>Upcoming ({counts.upcoming})</span>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('final')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                statusFilter === 'final'
                  ? 'bg-amber-500 text-slate-950'
                  : 'border border-white/10 bg-[#090B0F] text-slate-300 hover:text-white'
              }`}
            >
              <CheckCircle2 className="h-3 w-3" />
              <span>Results ({counts.final})</span>
            </button>
          </div>

          {/* Quick Search */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={eventSearch}
                onChange={(e) => setEventSearch(e.target.value)}
                placeholder="Search team, fighter, or league..."
                className="w-full sm:w-64 rounded-lg border border-white/10 bg-[#090B0F] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>

            {availableLeagues.length > 0 && (
              <select
                value={leagueFilter}
                onChange={(e) => setLeagueFilter(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#090B0F] px-3 py-1.5 text-xs text-white focus:border-amber-500 focus:outline-none"
              >
                <option value="ALL">All Leagues &amp; Cards</option>
                {availableLeagues.map((lg) => (
                  <option key={lg} value={lg}>
                    {lg}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {eventsError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {eventsError}
        </div>
      )}

      {/* Main Split: Left Event Cards with 'Where to Watch' | Right IPTV Sports Lineup */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Fixture List (8 Cols) */}
        <section className="lg:col-span-8 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-white">
              {sportTab === 'football'
                ? 'Football Matches'
                : sportTab === 'boxing'
                ? 'Boxing Bouts & Fight Cards'
                : 'Sports Matches & Fight Cards'}{' '}
              <span className="font-mono-nums text-xs font-normal text-slate-400">
                ({filteredEvents.length})
              </span>
            </h3>
            <span className="text-xs text-slate-400">
              Pick an event to see TV channels &amp; direct IPTV streams
            </span>
          </div>

          {loadingEvents && filteredEvents.length === 0 ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-32 animate-pulse rounded-xl border border-white/10 bg-[#0F131B]"
                />
              ))}
            </div>
          ) : filteredEvents.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#0F131B] p-10 text-center space-y-2">
              <Trophy className="mx-auto h-8 w-8 text-slate-600" />
              <p className="text-sm font-medium text-white">No sporting events matched your filters.</p>
              <p className="text-xs text-slate-400">
                Try switching between Football and Boxing, or clearing your search term.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSportTab('all');
                  setStatusFilter('all');
                  setLeagueFilter('ALL');
                  setEventSearch('');
                }}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Reset All Filters
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredEvents.map((ev) => {
                const playlistMatches = findEventPlaylistMatches(ev);
                const watchGroups =
                  ev.watchChannels && ev.watchChannels.length > 0
                    ? ev.watchChannels
                    : ev.broadcast
                    ? [{ region: 'Broadcast', channels: ev.broadcast.split(/[·,]/).map((s) => s.trim()).filter(Boolean) }]
                    : [];

                const isLive = ev.status === 'live';
                const isFinal = ev.status === 'final';

                return (
                  <div
                    key={ev.id}
                    className={`rounded-xl border p-4 sm:p-5 space-y-4 transition-all ${
                      isLive
                        ? 'border-rose-500/40 bg-[#120E15]'
                        : 'border-white/10 bg-[#0F131B] hover:border-white/20'
                    }`}
                  >
                    {/* Header Row: League, Live indicator, Date */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-amber-400">{ev.league}</span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        {isLive ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-2.5 py-0.5 font-bold text-rose-400 border border-rose-500/30 animate-pulse">
                            <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                            <span>{ev.statusText || 'LIVE NOW'}</span>
                          </span>
                        ) : isFinal ? (
                          <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-slate-400">
                            <span>Final · {ev.statusText}</span>
                          </span>
                        ) : (
                          <span className="text-slate-300 font-medium">Upcoming · {ev.statusText}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-slate-400">
                        <Calendar className="h-3 w-3 text-slate-500" />
                        <span className="font-mono-nums">{formatEventDateTime(ev.startIso)}</span>
                      </div>
                    </div>

                    {/* Middle: Teams or Fighters Display */}
                    {ev.sport === 'football' && ev.homeTeam && ev.awayTeam ? (
                      <div className="flex items-center justify-between gap-4 py-1">
                        {/* Home Team */}
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-[#161B24] border border-white/10 flex items-center justify-center">
                            {ev.homeLogo && !failedLogos[`${ev.id}-h`] ? (
                              <img
                                src={ev.homeLogo}
                                alt={ev.homeTeam}
                                referrerPolicy="no-referrer"
                                onError={() => setFailedLogos((p) => ({ ...p, [`${ev.id}-h`]: true }))}
                                className="h-8 w-8 object-contain"
                              />
                            ) : (
                              <Trophy className="h-5 w-5 text-slate-500" />
                            )}
                          </div>
                          <span className="truncate text-base font-semibold text-white">
                            {ev.homeTeam}
                          </span>
                        </div>

                        {/* Score or VS Badge */}
                        <div className="font-mono-nums shrink-0 rounded-lg border border-white/10 bg-[#090B0F] px-4 py-1.5 text-base font-bold text-white shadow-inner">
                          {isLive || isFinal
                            ? `${ev.homeScore ?? '0'} - ${ev.awayScore ?? '0'}`
                            : 'VS'}
                        </div>

                        {/* Away Team */}
                        <div className="flex min-w-0 flex-1 items-center justify-end gap-3 text-right">
                          <span className="truncate text-base font-semibold text-white">
                            {ev.awayTeam}
                          </span>
                          <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-[#161B24] border border-white/10 flex items-center justify-center">
                            {ev.awayLogo && !failedLogos[`${ev.id}-a`] ? (
                              <img
                                src={ev.awayLogo}
                                alt={ev.awayTeam}
                                referrerPolicy="no-referrer"
                                onError={() => setFailedLogos((p) => ({ ...p, [`${ev.id}-a`]: true }))}
                                className="h-8 w-8 object-contain"
                              />
                            ) : (
                              <Trophy className="h-5 w-5 text-slate-500" />
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      /* Boxing Bout Card */
                      <div className="flex items-center justify-between gap-4 py-1">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <Shield className="h-4 w-4 text-amber-400" />
                            <h4 className="text-lg font-bold text-white">{ev.title}</h4>
                          </div>
                          {ev.venue && (
                            <p className="text-xs text-slate-400">{ev.venue}</p>
                          )}
                        </div>
                        {ev.poster && (
                          <img
                            src={ev.poster}
                            alt={ev.title}
                            referrerPolicy="no-referrer"
                            className="h-12 w-18 object-cover rounded-md border border-white/10"
                          />
                        )}
                      </div>
                    )}

                    {/* WHERE TO WATCH SECTION (The core requested feature!) */}
                    <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-1.5">
                        <div className="flex items-center gap-1.5">
                          <Tv className="h-3.5 w-3.5 text-amber-400" />
                          <span className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                            Where to Watch This Event
                          </span>
                        </div>
                        {ev.venue && (
                          <span className="text-[11px] text-slate-500 truncate max-w-xs">{ev.venue}</span>
                        )}
                      </div>

                      {/* 1. Official TV Broadcast Networks */}
                      {watchGroups.length > 0 && (
                        <div className="space-y-1.5">
                          {watchGroups.map((grp) => (
                            <div
                              key={`${ev.id}-${grp.region}`}
                              className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs"
                            >
                              <span className="inline-flex items-center gap-1 font-semibold text-slate-400 shrink-0">
                                <Globe className="h-3 w-3 text-slate-500" />
                                {grp.region}:
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {grp.channels.map((net) => (
                                  <span
                                    key={net}
                                    className="inline-flex items-center rounded bg-white/5 px-2 py-0.5 text-xs font-medium text-slate-200 border border-white/5"
                                  >
                                    {net}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* 2. Direct Channels in User's Connected IPTV Playlist */}
                      <div className="pt-1">
                        {playlistMatches.length > 0 ? (
                          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2.5 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                                <Play className="h-3 w-3 fill-emerald-300" />
                                Available In Your Playlist (1-Click Tune):
                              </span>
                              <span className="text-[10px] text-emerald-400 font-mono-nums">
                                {playlistMatches.length} stream{playlistMatches.length > 1 ? 's' : ''} matched
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {playlistMatches.map(({ channel: ch, matchReason }) => (
                                <button
                                  key={ch.id}
                                  type="button"
                                  onClick={() => handleTune(ch)}
                                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 transition-colors shadow-sm"
                                >
                                  <Play className="h-3.5 w-3.5 fill-slate-950" />
                                  <span className="font-mono-nums">
                                    CH {String(ch.num).padStart(3, '0')}
                                  </span>
                                  <span>{ch.name}</span>
                                  <span className="text-[10px] font-normal opacity-75">
                                    ({matchReason})
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : livePlaylistChannels.length > 0 ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-400">
                            <span>
                              Network not directly named in playlist. Browse matching sports streams on the right.
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const firstNet = watchGroups[0]?.channels[0] || 'sport';
                                setShowAllChannels(true);
                                setChannelSearch(firstNet.split(' ')[0]);
                              }}
                              className="text-xs font-medium text-amber-400 hover:underline"
                            >
                              Search Playlist for Sports Channels &rarr;
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2 pt-1 text-xs text-slate-400">
                            <span>Connect your IPTV playlist to stream directly in the app.</span>
                            <button
                              type="button"
                              onClick={onOpenPlaylists}
                              className="font-semibold text-amber-400 hover:underline"
                            >
                              Add Playlist &rarr;
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Bottom Actions: Match Preview Trailer */}
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleWatchPreview(ev.title, ev.sport)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 transition-colors"
                      >
                        <Clapperboard className="h-3.5 w-3.5 text-amber-400" />
                        <span>Watch Preview &amp; Highlights</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Sidebar: IPTV Sports Channels Directory (4 Cols) */}
        <aside className="lg:col-span-4 rounded-xl border border-white/10 bg-[#0F131B] p-4 flex flex-col max-h-[780px]">
          <div className="pb-3 border-b border-white/10 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tv className="h-4 w-4 text-amber-400" />
                <h4 className="text-sm font-semibold text-white">IPTV Sports Channels</h4>
              </div>
              <span className="font-mono-nums text-xs text-slate-400">
                {sportsChannels.length} channel{sportsChannels.length !== 1 ? 's' : ''}
              </span>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={channelSearch}
                onChange={(e) => setChannelSearch(e.target.value)}
                placeholder="Search Sky, TNT, DAZN, ESPN..."
                className="w-full rounded-lg border border-white/10 bg-[#090B0F] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-3 flex-1 overflow-y-auto divide-y divide-white/5 pr-1">
            {sportsChannels.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <Tv className="mx-auto h-6 w-6 text-slate-600" />
                <p className="text-xs text-slate-400">No sports channels loaded yet.</p>
                <button
                  type="button"
                  onClick={onOpenPlaylists}
                  className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                >
                  Load Playlists
                </button>
              </div>
            ) : (
              sportsChannels.map((ch) => {
                const isSelected = activeChannel?.id === ch.id;

                return (
                  <div
                    key={ch.id}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg transition-colors ${
                      isSelected ? 'bg-amber-500/20 border border-amber-500/40' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleTune(ch)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <span className="font-mono-nums w-7 shrink-0 text-xs text-slate-500">
                        {String(ch.num).padStart(3, '0')}
                      </span>
                      <div className="h-7 w-8 shrink-0 overflow-hidden rounded bg-[#161B24] border border-white/10 flex items-center justify-center">
                        {ch.logo ? (
                          <img
                            src={ch.logo}
                            alt={ch.name}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-contain p-0.5"
                          />
                        ) : (
                          <Tv className="h-3 w-3 text-slate-500" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-xs font-medium ${
                            isSelected ? 'text-amber-400' : 'text-slate-100'
                          }`}
                        >
                          {ch.name}
                        </p>
                        <p className="truncate text-[10px] text-slate-500">{ch.group}</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleTune(ch)}
                      title="Tune Live"
                      className="inline-flex h-7 w-7 items-center justify-center rounded bg-amber-500/10 text-amber-400 hover:bg-amber-500 hover:text-slate-950 transition-colors shrink-0"
                    >
                      <Play className="h-3 w-3 fill-current" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
