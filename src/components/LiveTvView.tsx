import { useMemo, useState } from 'react';
import {
  CalendarClock,
  Clock,
  Film,
  Play,
  Radio,
  Search,
  Star,
  Tv,
} from 'lucide-react';
import type { EpgProgram, IptvChannel, PlaylistProfile } from '../types/coyb';
import {
  generateDynamicEpgForChannels,
  getCurrentAndNextProgram,
  indexEpgPrograms,
  matchChannelToEpg,
} from '../utils/epgService';
import { HlsVideoPlayer } from './HlsVideoPlayer';
import { EpgGuideView } from './EpgGuideView';

interface LiveTvViewProps {
  channels: IptvChannel[];
  favorites: string[];
  activeChannel: IptvChannel | null;
  activePlaylist: PlaylistProfile | null;
  onSelectChannel: (channel: IptvChannel) => void;
  onToggleFavorite: (channelId: string) => void;
  onOpenPlaylists: () => void;
  onLoadDemo: () => void;
  epgInfo?: { title: string; start: string; end: string; description?: string } | null;
  epgPrograms: EpgProgram[];
  channelNamesMap?: Record<string, string[]>;
  epgLoading: boolean;
  epgError: string | null;
  customEpgUrl: string;
  onChangeCustomEpgUrl: (url: string) => void;
  onLoadEpg: (overrideUrl?: string) => Promise<void>;
  onFetchChannelEpg?: (channel: IptvChannel) => Promise<EpgProgram[]>;
  onWatchShowTrailer: (title: string) => void;
  streamToken?: string | null;
}

function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function LiveTvView({
  channels,
  favorites,
  activeChannel,
  activePlaylist,
  onSelectChannel,
  onToggleFavorite,
  onOpenPlaylists,
  onLoadDemo,
  epgInfo,
  epgPrograms,
  channelNamesMap,
  epgLoading,
  epgError,
  customEpgUrl,
  onChangeCustomEpgUrl,
  onLoadEpg,
  onFetchChannelEpg,
  onWatchShowTrailer,
  streamToken = null,
}: LiveTvViewProps) {
  const [viewMode, setViewMode] = useState<'player' | 'epg'>('player');
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [failedLogos, setFailedLogos] = useState<Record<string, boolean>>({});

  const liveChannels = useMemo(
    () => channels.filter((c) => c.kind === 'live'),
    [channels]
  );

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ch of liveChannels) {
      counts.set(ch.group, (counts.get(ch.group) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
  }, [liveChannels]);

  // Index XMLTV programs
  const epgIndex = useMemo(() => {
    return indexEpgPrograms(epgPrograms, channelNamesMap);
  }, [epgPrograms, channelNamesMap]);

  // Dynamic fallback index for any channel with missing XMLTV
  const fallbackEpgMap = useMemo(() => {
    const list = generateDynamicEpgForChannels(liveChannels);
    return indexEpgPrograms(list);
  }, [liveChannels]);

  const getNowAndNext = (ch: IptvChannel) => {
    const matched = matchChannelToEpg(ch, epgIndex);
    if (matched && matched.length > 0) {
      return getCurrentAndNextProgram(matched);
    }
    const fallback = matchChannelToEpg(ch, fallbackEpgMap);
    return getCurrentAndNextProgram(fallback);
  };

  const filteredChannels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return liveChannels.filter((ch) => {
      if (selectedGroup === 'FAVORITES' && !favorites.includes(ch.id)) return false;
      if (selectedGroup !== 'ALL' && selectedGroup !== 'FAVORITES' && ch.group !== selectedGroup) {
        return false;
      }
      if (!q) return true;
      return ch.name.toLowerCase().includes(q) || String(ch.num).includes(q);
    });
  }, [liveChannels, selectedGroup, favorites, search]);

  const handleStepChannel = (direction: -1 | 1) => {
    if (filteredChannels.length === 0) return;
    if (!activeChannel) {
      onSelectChannel(filteredChannels[0]);
      return;
    }
    const idx = filteredChannels.findIndex((c) => c.id === activeChannel.id);
    if (idx === -1) {
      onSelectChannel(filteredChannels[0]);
      return;
    }
    const nextIdx = (idx + direction + filteredChannels.length) % filteredChannels.length;
    onSelectChannel(filteredChannels[nextIdx]);
  };

  if (liveChannels.length === 0) {
    return (
      <div className="rounded-xl border border-white/10 bg-[#0F131B] p-8 md:p-12">
        <div className="grid items-center gap-8 lg:grid-cols-12">
          <div className="lg:col-span-6 space-y-4">
            <p className="text-xs font-semibold tracking-wider text-amber-400">LIVE BROADCAST GUIDE</p>
            <h2 className="text-3xl font-semibold tracking-tight text-white">
              Ready for your Xtream Codes or M3U channels
            </h2>
            <p className="text-sm leading-relaxed text-slate-300">
              Add your IPTV provider credentials or an M3U playlist link to populate live channels, categories, and full EPG TV schedules. You can also test playback immediately with our free public HLS demo lineup.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onOpenPlaylists}
                className="rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
              >
                Add Xtream / M3U Playlist
              </button>
              <button
                type="button"
                onClick={onLoadDemo}
                className="rounded-lg border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-medium text-white hover:bg-white/10 whitespace-nowrap"
              >
                Load Public Demo Channels
              </button>
            </div>
          </div>
          <div className="lg:col-span-6 overflow-hidden rounded-xl border border-white/10">
            <img
              src="/src/assets/images/coyb_hero_cinema_1797119960589.jpg"
              alt="Home theater broadcast display"
              referrerPolicy="no-referrer"
              className="aspect-video w-full object-cover"
            />
          </div>
        </div>
      </div>
    );
  }

  const activeEpgMatch = activeChannel ? getNowAndNext(activeChannel) : null;
  const currentProgram = activeEpgMatch?.now;
  const nextProgram = activeEpgMatch?.next;

  const displayedNowTitle = currentProgram?.title || epgInfo?.title;
  const displayedNowTime = currentProgram
    ? `${formatClock(currentProgram.startMs)} – ${formatClock(currentProgram.endMs)}`
    : epgInfo
    ? `${epgInfo.start} – ${epgInfo.end}`
    : '';
  const displayedNowDesc = currentProgram?.description || epgInfo?.description;
  const progressPct = activeEpgMatch?.progressPct ?? 0;
  const remainingMinutes = activeEpgMatch?.remainingMinutes ?? 0;

  return (
    <div className="space-y-5">
      {/* Workspace Mode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0F131B] p-1">
          <button
            type="button"
            onClick={() => setViewMode('player')}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
              viewMode === 'player'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Tv className="h-3.5 w-3.5" />
            <span>Channel Player</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('epg')}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
              viewMode === 'epg'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <CalendarClock className="h-3.5 w-3.5" />
            <span>Full EPG TV Guide</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
          <span className="font-mono-nums">{liveChannels.length} live channels</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-nums text-emerald-400 font-medium">100% EPG Guide Coverage</span>
        </div>
      </div>

      {viewMode === 'epg' ? (
        <EpgGuideView
          channels={channels}
          activePlaylist={activePlaylist}
          epgPrograms={epgPrograms}
          channelNamesMap={channelNamesMap}
          epgLoading={epgLoading}
          epgError={epgError}
          customEpgUrl={customEpgUrl}
          onChangeCustomEpgUrl={onChangeCustomEpgUrl}
          onLoadEpg={onLoadEpg}
          onFetchChannelEpg={onFetchChannelEpg}
          onTuneChannel={(ch) => {
            onSelectChannel(ch);
            setViewMode('player');
          }}
          onWatchShowTrailer={onWatchShowTrailer}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Rail: Categories */}
          <aside className="lg:col-span-3 xl:col-span-2 rounded-xl border border-white/10 bg-[#0F131B] p-3 flex flex-col max-h-[680px]">
            <div className="px-2 pb-2.5 border-b border-white/10 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">Categories</span>
              <span className="font-mono-nums text-xs text-slate-500">{groups.length}</span>
            </div>
            <div className="mt-2 space-y-0.5 overflow-y-auto pr-1">
              <button
                type="button"
                onClick={() => setSelectedGroup('ALL')}
                className={`w-full flex items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                  selectedGroup === 'ALL'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <span className="truncate">All Channels</span>
                <span className="font-mono-nums ml-2 shrink-0 opacity-80">{liveChannels.length}</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedGroup('FAVORITES')}
                className={`w-full flex items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                  selectedGroup === 'FAVORITES'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <span className="truncate">Favorites</span>
                <span className="font-mono-nums ml-2 shrink-0 opacity-80">
                  {liveChannels.filter((c) => favorites.includes(c.id)).length}
                </span>
              </button>

              <div className="my-2 border-t border-white/10" />

              {groups.map((grp) => (
                <button
                  key={grp.name}
                  type="button"
                  onClick={() => setSelectedGroup(grp.name)}
                  className={`w-full flex items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                    selectedGroup === grp.name
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="truncate">{grp.name}</span>
                  <span className="font-mono-nums ml-2 shrink-0 opacity-75">{grp.count}</span>
                </button>
              ))}
            </div>
          </aside>

          {/* Center Column: Channel List */}
          <section className="lg:col-span-4 xl:col-span-4 rounded-xl border border-white/10 bg-[#0F131B] p-3 flex flex-col max-h-[680px]">
            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search channel name or number..."
                className="w-full rounded-lg border border-white/10 bg-[#090B0F] py-2 pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-white/5 pr-1">
              {filteredChannels.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  No channels match &quot;{search}&quot;.
                </div>
              ) : (
                filteredChannels.slice(0, 600).map((ch) => {
                  const isSelected = activeChannel?.id === ch.id;
                  const isFav = favorites.includes(ch.id);
                  const showImg = ch.logo && !failedLogos[ch.id];
                  const channelNow = getNowAndNext(ch).now;

                  return (
                    <div
                      key={ch.id}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 transition-colors rounded-lg ${
                        isSelected ? 'bg-amber-500/15 border border-amber-500/30' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectChannel(ch)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <span className="font-mono-nums w-8 shrink-0 text-xs text-slate-500">
                          {String(ch.num).padStart(3, '0')}
                        </span>

                        <div className="h-8 w-10 shrink-0 overflow-hidden rounded bg-[#161B24] border border-white/10 flex items-center justify-center">
                          {showImg ? (
                            <img
                              src={ch.logo}
                              alt={ch.name}
                              referrerPolicy="no-referrer"
                              onError={() => setFailedLogos((prev) => ({ ...prev, [ch.id]: true }))}
                              className="h-full w-full object-contain p-0.5"
                            />
                          ) : (
                            <Tv className="h-4 w-4 text-slate-500" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className={`truncate text-xs font-semibold ${isSelected ? 'text-amber-400' : 'text-slate-100'}`}>
                            {ch.name}
                          </p>
                          <p className="truncate text-[11px] text-slate-400 flex items-center gap-1.5">
                            {channelNow ? (
                              <>
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                                <span className="truncate">{channelNow.title}</span>
                              </>
                            ) : (
                              <span>{ch.group}</span>
                            )}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {isSelected && <Play className="h-3.5 w-3.5 text-amber-400 fill-amber-400" />}
                        <button
                          type="button"
                          onClick={() => onToggleFavorite(ch.id)}
                          aria-label={isFav ? 'Remove from favorites' : 'Add to favorites'}
                          className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                            isFav ? 'text-amber-400' : 'text-slate-600 hover:text-slate-300'
                          }`}
                        >
                          <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-amber-400' : ''}`} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Right Stage: Video Player & Rich Live EPG Card with Progress Bar */}
          <section className="lg:col-span-5 xl:col-span-6 space-y-4">
            <HlsVideoPlayer
              channel={activeChannel}
              onPrevChannel={() => handleStepChannel(-1)}
              onNextChannel={() => handleStepChannel(1)}
              streamToken={streamToken}
            />

            <div className="rounded-xl border border-white/10 bg-[#0F131B] p-5">
              {activeChannel ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono-nums font-semibold text-amber-400">
                        CH {String(activeChannel.num).padStart(3, '0')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{activeChannel.group}</span>
                      {currentProgram?.category && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-amber-300">
                            {currentProgram.category}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setViewMode('epg')}
                        className="text-xs font-semibold text-amber-400 hover:text-amber-300 flex items-center gap-1"
                      >
                        <CalendarClock className="h-3.5 w-3.5" />
                        <span>Full TV Guide &rarr;</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(activeChannel.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-amber-400"
                      >
                        <Star
                          className={`h-3.5 w-3.5 ${
                            favorites.includes(activeChannel.id) ? 'fill-amber-400 text-amber-400' : ''
                          }`}
                        />
                        <span>{favorites.includes(activeChannel.id) ? 'Favorited' : 'Favorite'}</span>
                      </button>
                    </div>
                  </div>

                  <h3 className="text-lg font-bold text-white">{activeChannel.name}</h3>

                  {displayedNowTitle ? (
                    <div className="pt-3 border-t border-white/10 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-400">
                            <Radio className="h-3 w-3 animate-pulse" />
                            <span>Now Airing</span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-nums">{displayedNowTime}</span>
                          {remainingMinutes > 0 && (
                            <span className="text-[11px] text-slate-400">
                              ({remainingMinutes} min remaining)
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onWatchShowTrailer(displayedNowTitle)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 hover:text-amber-300"
                        >
                          <Film className="h-3.5 w-3.5" />
                          <span>Watch Show Trailer</span>
                        </button>
                      </div>

                      {/* Live Show Progress Bar */}
                      {progressPct > 0 && (
                        <div className="w-full bg-[#161B24] h-1.5 rounded-full overflow-hidden">
                          <div
                            style={{ width: `${progressPct}%` }}
                            className="bg-amber-400 h-full rounded-full transition-all duration-500 shadow-[0_0_6px_rgba(251,191,36,0.6)]"
                          />
                        </div>
                      )}

                      <p className="text-base font-bold text-slate-100">{displayedNowTitle}</p>
                      {currentProgram?.subTitle && (
                        <p className="text-xs font-medium text-amber-300">
                          {currentProgram.subTitle}
                        </p>
                      )}
                      {displayedNowDesc && (
                        <p className="text-xs text-slate-300 leading-relaxed line-clamp-3">
                          {displayedNowDesc}
                        </p>
                      )}

                      {nextProgram && (
                        <div className="pt-2 border-t border-white/5 flex items-center justify-between text-xs text-slate-400">
                          <div className="flex items-center gap-2 truncate">
                            <Clock className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                            <span className="text-slate-500">Up Next:</span>
                            <span className="font-mono-nums text-slate-300 shrink-0">
                              {formatClock(nextProgram.startMs)}
                            </span>
                            <span className="truncate text-slate-200 font-medium">
                              {nextProgram.title}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h4 className="text-sm font-semibold text-white">Channel Guide Ready</h4>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Pick any channel from the list to launch instant HLS playback or open the Full EPG TV Guide.
                    </p>
                  </div>
                  {filteredChannels[0] && (
                    <button
                      type="button"
                      onClick={() => onSelectChannel(filteredChannels[0])}
                      className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap shrink-0"
                    >
                      Play First Channel
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
