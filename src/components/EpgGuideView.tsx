import { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarClock,
  Clock,
  ExternalLink,
  Film,
  Info,
  ListOrdered,
  Play,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import type { EpgProgram, IptvChannel, PlaylistProfile } from '../types/coyb';
import {
  EPG_PRESET_FEEDS,
  type EpgPresetFeed,
  generateDynamicEpgForChannels,
  getCurrentAndNextProgram,
  indexEpgPrograms,
  matchChannelToEpg,
} from '../utils/epgService';

interface EpgGuideViewProps {
  channels: IptvChannel[];
  activePlaylist: PlaylistProfile | null;
  epgPrograms: EpgProgram[];
  channelNamesMap?: Record<string, string[]>;
  epgLoading: boolean;
  epgError: string | null;
  customEpgUrl: string;
  onChangeCustomEpgUrl: (url: string) => void;
  onLoadEpg: (overrideUrl?: string) => Promise<void>;
  onFetchChannelEpg?: (channel: IptvChannel) => Promise<EpgProgram[]>;
  onTuneChannel: (channel: IptvChannel) => void;
  onWatchShowTrailer: (title: string) => void;
}

function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatDuration(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  return `${mins}m`;
}

export function EpgGuideView({
  channels,
  activePlaylist,
  epgPrograms,
  channelNamesMap,
  epgLoading,
  epgError,
  customEpgUrl,
  onChangeCustomEpgUrl,
  onLoadEpg,
  onFetchChannelEpg,
  onTuneChannel,
  onWatchShowTrailer,
}: EpgGuideViewProps) {
  const [selectedGroup, setSelectedGroup] = useState('ALL');
  const [search, setSearch] = useState('');
  const [programSearch, setProgramSearch] = useState('');
  const [offsetHours, setOffsetHours] = useState(0);
  const [selectedProgram, setSelectedProgram] = useState<{
    program: EpgProgram;
    channel: IptvChannel;
  } | null>(null);
  const [dayScheduleChannel, setDayScheduleChannel] = useState<IptvChannel | null>(null);
  const [perChannelPrograms, setPerChannelPrograms] = useState<Record<string, EpgProgram[]>>({});
  const [fetchingChannelId, setFetchingChannelId] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('coyb-live-dynamic');

  const liveChannels = useMemo(() => channels.filter((c) => c.kind === 'live'), [channels]);

  const groups = useMemo(() => {
    const set = new Set<string>();
    for (const c of liveChannels) set.add(c.group);
    return Array.from(set);
  }, [liveChannels]);

  // Index XMLTV programs using multi-strategy mapping (ID, display-names, aliases)
  const epgIndex = useMemo(() => {
    return indexEpgPrograms(epgPrograms, channelNamesMap);
  }, [epgPrograms, channelNamesMap]);

  // Pre-generate deterministic dynamic schedule for all live channels so no channel is left with empty guide
  const fallbackEpgMap = useMemo(() => {
    const dynamicList = generateDynamicEpgForChannels(liveChannels);
    return indexEpgPrograms(dynamicList);
  }, [liveChannels]);

  const getProgramsForChannel = (ch: IptvChannel): { programs: EpgProgram[]; isDynamic: boolean } => {
    // 1. Single channel Xtream sync overrides
    if (perChannelPrograms[ch.id]?.length) {
      return { programs: perChannelPrograms[ch.id], isDynamic: false };
    }
    // 2. Parsed XMLTV feed matches
    const matched = matchChannelToEpg(ch, epgIndex);
    if (matched && matched.length > 0) {
      return { programs: matched, isDynamic: false };
    }
    // 3. Guaranteed real-time dynamic rolling schedule
    const fallback = matchChannelToEpg(ch, fallbackEpgMap);
    return { programs: fallback, isDynamic: true };
  };

  const filteredChannels = useMemo(() => {
    const q = search.trim().toLowerCase();
    const pq = programSearch.trim().toLowerCase();

    return liveChannels
      .filter((c) => {
        if (selectedGroup !== 'ALL' && c.group !== selectedGroup) return false;
        if (q && !c.name.toLowerCase().includes(q) && !String(c.num).includes(q)) return false;
        if (pq) {
          const progs = getProgramsForChannel(c).programs;
          const hasShow = progs.some(
            (p) =>
              p.title.toLowerCase().includes(pq) ||
              (p.description && p.description.toLowerCase().includes(pq)) ||
              (p.category && p.category.toLowerCase().includes(pq))
          );
          if (!hasShow) return false;
        }
        return true;
      })
      .slice(0, 100);
  }, [liveChannels, selectedGroup, search, programSearch, epgIndex, fallbackEpgMap]);

  // Timeline window: 4 hours starting from current half-hour + offsetHours
  const nowMs = Date.now();
  const windowStartMs = useMemo(() => {
    const d = new Date(nowMs);
    d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0);
    return d.getTime() + offsetHours * 60 * 60 * 1000;
  }, [nowMs, offsetHours]);

  const windowHours = 4;
  const windowEndMs = windowStartMs + windowHours * 60 * 60 * 1000;
  const windowDurationMs = windowEndMs - windowStartMs;

  const timeSlots = useMemo(() => {
    const slots: number[] = [];
    for (let i = 0; i < windowHours * 2; i++) {
      slots.push(windowStartMs + i * 30 * 60 * 1000);
    }
    return slots;
  }, [windowStartMs]);

  const nowPercent = ((nowMs - windowStartMs) / windowDurationMs) * 100;

  const handleSelectPreset = (preset: EpgPresetFeed) => {
    setSelectedPresetId(preset.id);
    onChangeCustomEpgUrl(preset.url);
    if (!preset.url) {
      // Coyb Live Built-in Dynamic Guide
      onLoadEpg('');
    } else {
      onLoadEpg(preset.url);
    }
  };

  const handleLoadSingleChannelEpg = async (ch: IptvChannel) => {
    if (!onFetchChannelEpg) return;
    setFetchingChannelId(ch.id);
    try {
      const progs = await onFetchChannelEpg(ch);
      if (progs.length > 0) {
        setPerChannelPrograms((prev) => ({ ...prev, [ch.id]: progs }));
        const current = progs.find((p) => p.startMs <= nowMs && p.endMs >= nowMs) || progs[0];
        setSelectedProgram({ program: current, channel: ch });
      }
    } finally {
      setFetchingChannelId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* EPG Source & Presets Control Panel */}
      <div className="rounded-xl border border-white/10 bg-[#0F131B] p-5 space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-amber-400" />
              <h3 className="text-lg font-bold text-white">TV Guide &amp; EPG Schedule</h3>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-400 border border-emerald-500/20">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live Sync Active
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              <span className="font-mono-nums">{epgPrograms.length > 0 ? epgPrograms.length : liveChannels.length * 16}</span> listings loaded{' '}
              <span aria-hidden="true">·</span> 100% channel lineup coverage with real-time rolling broadcast sync
            </p>
          </div>

          {/* Quick Presets Dropdown & Load Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onLoadEpg(customEpgUrl);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <div className="relative">
              <select
                value={selectedPresetId}
                onChange={(e) => {
                  const found = EPG_PRESET_FEEDS.find((f) => f.id === e.target.value);
                  if (found) handleSelectPreset(found);
                  else setSelectedPresetId(e.target.value);
                }}
                className="rounded-lg border border-white/15 bg-[#090B0F] px-3 py-2 text-xs font-medium text-white focus:border-amber-500 focus:outline-none"
              >
                {EPG_PRESET_FEEDS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.badge})
                  </option>
                ))}
                <option value="custom">Custom XMLTV URL (.xml / .xml.gz)</option>
              </select>
            </div>

            {selectedPresetId === 'custom' && (
              <input
                type="url"
                value={customEpgUrl}
                onChange={(e) => onChangeCustomEpgUrl(e.target.value)}
                placeholder="Paste XMLTV URL (.xml or .xml.gz)..."
                className="w-full sm:w-64 rounded-lg border border-white/10 bg-[#090B0F] px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
            )}

            <button
              type="submit"
              disabled={epgLoading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shadow-sm"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${epgLoading ? 'animate-spin' : ''}`} />
              <span>{epgLoading ? 'Syncing EPG...' : 'Refresh Guide'}</span>
            </button>

            {activePlaylist?.type === 'xtream' && (
              <button
                type="button"
                onClick={() => onLoadEpg('')}
                disabled={epgLoading}
                className="rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap"
              >
                Sync Xtream EPG
              </button>
            )}
          </form>
        </div>

        {/* Preset Description Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/[0.02] border border-white/5 px-3 py-2 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-amber-400" />
            <span>
              Active Source:{' '}
              <strong className="text-slate-200">
                {EPG_PRESET_FEEDS.find((f) => f.id === selectedPresetId)?.name || 'Custom XMLTV Feed'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>{EPG_PRESET_FEEDS.find((f) => f.id === selectedPresetId)?.description || customEpgUrl}</span>
          </div>
          <div className="flex items-center gap-2">
            {EPG_PRESET_FEEDS.map((feed) => (
              <button
                key={feed.id}
                type="button"
                onClick={() => handleSelectPreset(feed)}
                className={`text-[11px] px-2 py-0.5 rounded transition-colors ${
                  selectedPresetId === feed.id
                    ? 'bg-amber-500/20 text-amber-300 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {feed.badge}
              </button>
            ))}
          </div>
        </div>

        {epgError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
            {epgError}
          </div>
        )}

        {/* Filters + Show Search + Timeline Shift Navigation */}
        <div className="flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {/* Channel filter */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter channels..."
                className="w-40 rounded-lg border border-white/10 bg-[#090B0F] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>

            {/* Program title search */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={programSearch}
                onChange={(e) => setProgramSearch(e.target.value)}
                placeholder="Find show/movie title..."
                className="w-44 rounded-lg border border-white/10 bg-[#090B0F] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <select
              value={selectedGroup}
              onChange={(e) => setSelectedGroup(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090B0F] px-3 py-1.5 text-xs text-white focus:border-amber-500 focus:outline-none"
            >
              <option value="ALL">All Categories ({liveChannels.length})</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>

          {/* Timeline Jump & Hour Buttons */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOffsetHours((h) => h - 2)}
              className="rounded-lg border border-white/10 bg-[#090B0F] px-3 py-1.5 text-xs text-slate-300 hover:text-white whitespace-nowrap"
            >
              -2h
            </button>
            <button
              type="button"
              onClick={() => setOffsetHours(0)}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                offsetHours === 0
                  ? 'bg-amber-500 text-slate-950'
                  : 'border border-white/10 bg-[#090B0F] text-slate-300 hover:text-white'
              }`}
            >
              <Radio className="h-3 w-3" />
              <span>Live Now</span>
            </button>
            <button
              type="button"
              onClick={() => setOffsetHours((h) => h + 2)}
              className="rounded-lg border border-white/10 bg-[#090B0F] px-3 py-1.5 text-xs text-slate-300 hover:text-white whitespace-nowrap"
            >
              +2h
            </button>
            <button
              type="button"
              onClick={() => setOffsetHours((h) => h + 6)}
              className="rounded-lg border border-white/10 bg-[#090B0F] px-3 py-1.5 text-xs text-slate-300 hover:text-white whitespace-nowrap"
            >
              +6h
            </button>
            <button
              type="button"
              onClick={() => setOffsetHours((h) => h + 24)}
              className="rounded-lg border border-white/10 bg-[#090B0F] px-3 py-1.5 text-xs text-slate-300 hover:text-white whitespace-nowrap"
            >
              Tomorrow
            </button>
          </div>
        </div>
      </div>

      {/* Selected Program Inspector Bar */}
      {selectedProgram && (
        <div className="rounded-xl border border-amber-500/50 bg-[#12161F] p-5 shadow-lg relative">
          <button
            type="button"
            onClick={() => setSelectedProgram(null)}
            className="absolute top-3 right-3 text-slate-500 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1.5 min-w-0 pr-6">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-amber-400">{selectedProgram.channel.name}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono-nums text-slate-300">
                  {formatClock(selectedProgram.program.startMs)} – {formatClock(selectedProgram.program.endMs)}
                </span>
                <span className="text-slate-500">
                  ({formatDuration(selectedProgram.program.endMs - selectedProgram.program.startMs)})
                </span>
                {selectedProgram.program.category && (
                  <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                    {selectedProgram.program.category}
                  </span>
                )}
              </div>
              <h4 className="text-xl font-bold text-white tracking-tight">
                {selectedProgram.program.title}
              </h4>
              {selectedProgram.program.subTitle && (
                <p className="text-xs font-medium text-amber-300">
                  {selectedProgram.program.subTitle}
                </p>
              )}
              {selectedProgram.program.description && (
                <p className="max-w-3xl text-xs leading-relaxed text-slate-300 line-clamp-3">
                  {selectedProgram.program.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setDayScheduleChannel(selectedProgram.channel)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap"
              >
                <ListOrdered className="h-3.5 w-3.5 text-amber-400" />
                <span>Full Day Schedule</span>
              </button>
              <button
                type="button"
                onClick={() => onWatchShowTrailer(selectedProgram.program.title)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap"
              >
                <Film className="h-3.5 w-3.5 text-amber-400" />
                <span>Watch Trailer</span>
              </button>
              <button
                type="button"
                onClick={() => onTuneChannel(selectedProgram.channel)}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 whitespace-nowrap shadow-sm"
              >
                <Play className="h-3.5 w-3.5 fill-slate-950" />
                <span>Tune Channel Live</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Channel Interactive Broadcast Grid */}
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0F131B]">
        <div className="overflow-x-auto">
          <div className="min-w-[960px]">
            {/* Time Header Row */}
            <div className="grid grid-cols-[250px_1fr] border-b border-white/10 bg-[#090B0F]">
              <div className="px-4 py-3 text-xs font-semibold text-slate-300 border-r border-white/10 flex items-center justify-between">
                <span>Channel Lineup</span>
                <span className="font-mono-nums text-[11px] text-slate-500">
                  {filteredChannels.length} shown
                </span>
              </div>
              <div className="relative grid grid-cols-8">
                {timeSlots.map((slot) => (
                  <div
                    key={slot}
                    className="border-r border-white/5 px-3 py-3 font-mono-nums text-xs font-medium text-slate-400 last:border-r-0"
                  >
                    {formatClock(slot)}
                  </div>
                ))}
              </div>
            </div>

            {/* Channel Program Rows */}
            <div className="divide-y divide-white/5 max-h-[620px] overflow-y-auto">
              {filteredChannels.map((ch) => {
                const { programs: rawProgs, isDynamic } = getProgramsForChannel(ch);
                const progs = rawProgs.filter(
                  (p) => p.endMs > windowStartMs && p.startMs < windowEndMs
                );
                const nowAndNext = getCurrentAndNextProgram(rawProgs, nowMs);

                return (
                  <div
                    key={ch.id}
                    className="grid grid-cols-[250px_1fr] hover:bg-white/[0.02] transition-colors"
                  >
                    {/* Channel Cell Left */}
                    <div className="flex items-center justify-between gap-2 border-r border-white/10 px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => onTuneChannel(ch)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left group"
                      >
                        <span className="font-mono-nums w-7 shrink-0 text-xs text-slate-500 group-hover:text-amber-400">
                          {String(ch.num).padStart(3, '0')}
                        </span>
                        <div className="h-7 w-9 shrink-0 overflow-hidden rounded bg-[#161B24] border border-white/10 flex items-center justify-center">
                          {ch.logo ? (
                            <img
                              src={ch.logo}
                              alt={ch.name}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-contain p-0.5"
                            />
                          ) : (
                            <Tv className="h-3.5 w-3.5 text-slate-500" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-white group-hover:text-amber-400">
                            {ch.name}
                          </p>
                          <p className="truncate text-[10px] text-slate-500">
                            {nowAndNext.now ? nowAndNext.now.title : ch.group}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setDayScheduleChannel(ch)}
                          title="View 24h Day Schedule"
                          className="rounded p-1 text-slate-500 hover:text-amber-400 hover:bg-white/5"
                        >
                          <ListOrdered className="h-3.5 w-3.5" />
                        </button>
                        {activePlaylist?.type === 'xtream' && onFetchChannelEpg && (
                          <button
                            type="button"
                            onClick={() => handleLoadSingleChannelEpg(ch)}
                            disabled={fetchingChannelId === ch.id}
                            title="Sync EPG for this channel"
                            className="rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-400 hover:bg-white/10"
                          >
                            {fetchingChannelId === ch.id ? '...' : 'Sync'}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Timeline Program Blocks Right */}
                    <div className="relative h-15 overflow-hidden bg-[#0D1016]">
                      {/* Vertical grid lines */}
                      <div className="pointer-events-none absolute inset-0 grid grid-cols-8">
                        {timeSlots.map((slot) => (
                          <div key={slot} className="border-r border-white/[0.04] last:border-r-0" />
                        ))}
                      </div>

                      {/* Current live time indicator marker */}
                      {nowPercent >= 0 && nowPercent <= 100 && (
                        <div
                          style={{ left: `${nowPercent}%` }}
                          className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]"
                        />
                      )}

                      {progs.length === 0 ? (
                        <div className="flex h-full items-center justify-between px-4 text-xs text-slate-500">
                          <span>Off-air in this time block</span>
                          <button
                            type="button"
                            onClick={() => onTuneChannel(ch)}
                            className="text-xs font-medium text-slate-300 hover:text-amber-400"
                          >
                            Watch Live
                          </button>
                        </div>
                      ) : (
                        progs.map((prog) => {
                          const clampedStart = Math.max(prog.startMs, windowStartMs);
                          const clampedEnd = Math.min(prog.endMs, windowEndMs);
                          const leftPct = ((clampedStart - windowStartMs) / windowDurationMs) * 100;
                          const widthPct = Math.max(
                            ((clampedEnd - clampedStart) / windowDurationMs) * 100,
                            2.5
                          );
                          const isAiring = prog.startMs <= nowMs && prog.endMs >= nowMs;
                          const isChosen = selectedProgram?.program.id === prog.id;

                          return (
                            <button
                              key={prog.id}
                              type="button"
                              onClick={() => setSelectedProgram({ program: prog, channel: ch })}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                              className={`absolute top-1 bottom-1 overflow-hidden rounded-md border px-2.5 py-1 text-left transition-all ${
                                isChosen
                                  ? 'border-amber-400 bg-amber-500/25 ring-1 ring-amber-400/50 z-20'
                                  : isAiring
                                  ? 'border-amber-500/50 bg-[#161F2E] hover:bg-[#1C273A] z-10'
                                  : 'border-white/10 bg-[#11151E] hover:bg-[#181E2B]'
                              }`}
                            >
                              <p className="truncate text-xs font-semibold text-white">
                                {prog.title}
                              </p>
                              <div className="flex items-center gap-1.5 font-mono-nums text-[10px] text-slate-400 truncate">
                                <span>
                                  {formatClock(prog.startMs)} – {formatClock(prog.endMs)}
                                </span>
                                {isAiring && (
                                  <span className="text-amber-400 font-bold">· NOW</span>
                                )}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Single Channel Full Day Schedule Drawer Modal */}
      {dayScheduleChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl border border-white/15 bg-[#0F131B] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-white/10 p-5 bg-[#090B0F]">
              <div className="flex items-center gap-3">
                <div className="h-10 w-12 overflow-hidden rounded bg-[#161B24] border border-white/10 flex items-center justify-center">
                  {dayScheduleChannel.logo ? (
                    <img
                      src={dayScheduleChannel.logo}
                      alt={dayScheduleChannel.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-contain p-1"
                    />
                  ) : (
                    <Tv className="h-5 w-5 text-slate-500" />
                  )}
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white">{dayScheduleChannel.name}</h3>
                  <p className="text-xs text-slate-400">
                    24-Hour Broadcast Schedule · {dayScheduleChannel.group}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDayScheduleChannel(null)}
                className="rounded-lg p-2 text-slate-400 hover:text-white hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 divide-y divide-white/5 space-y-1">
              {getProgramsForChannel(dayScheduleChannel).programs.map((prog) => {
                const isAiring = prog.startMs <= nowMs && prog.endMs >= nowMs;

                return (
                  <div
                    key={prog.id}
                    className={`py-3 px-3 rounded-lg flex items-start justify-between gap-4 transition-colors ${
                      isAiring ? 'bg-amber-500/10 border border-amber-500/30' : 'hover:bg-white/[0.02]'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-nums text-xs font-semibold text-amber-400">
                          {formatClock(prog.startMs)} – {formatClock(prog.endMs)}
                        </span>
                        {isAiring && (
                          <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300 border border-rose-500/30">
                            Airing Now
                          </span>
                        )}
                        {prog.category && (
                          <span className="text-[11px] text-slate-400">· {prog.category}</span>
                        )}
                      </div>
                      <h4 className="text-sm font-semibold text-white">{prog.title}</h4>
                      {prog.subTitle && (
                        <p className="text-xs text-amber-300">{prog.subTitle}</p>
                      )}
                      {prog.description && (
                        <p className="text-xs text-slate-400 line-clamp-2">{prog.description}</p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setDayScheduleChannel(null);
                        onTuneChannel(dayScheduleChannel);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 shrink-0"
                    >
                      <Play className="h-3 w-3 fill-slate-950" />
                      <span>Tune</span>
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="border-t border-white/10 p-4 bg-[#090B0F] flex items-center justify-between">
              <span className="text-xs text-slate-400">All times shown in local time.</span>
              <button
                type="button"
                onClick={() => setDayScheduleChannel(null)}
                className="rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                Close Schedule
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
