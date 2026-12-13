import { useEffect, useMemo, useState } from 'react';
import { Clapperboard, Film, Play, Search, Star, Tv } from 'lucide-react';
import type { IptvChannel, SeriesEpisode } from '../types/coyb';
import { HlsVideoPlayer } from './HlsVideoPlayer';
import { TrailerTheaterView } from './TrailerTheaterView';

interface VodGridViewProps {
  mode?: 'movie' | 'series';
  items: IptvChannel[];
  favorites: string[];
  onToggleFavorite: (id: string) => void;
  onOpenPlaylists: () => void;
  onLoadSeriesEpisodes?: (seriesItem: IptvChannel) => Promise<SeriesEpisode[]>;
  externalTrailerQuery?: string;
  onClearExternalTrailerQuery?: () => void;
  streamToken?: string | null;
}

export function VodGridView({
  mode = 'movie',
  items,
  favorites,
  onToggleFavorite,
  onOpenPlaylists,
  onLoadSeriesEpisodes,
  externalTrailerQuery = '',
  onClearExternalTrailerQuery,
  streamToken = null,
}: VodGridViewProps) {
  const [subTab, setSubTab] = useState<'catalog' | 'trailers'>('catalog');
  const [trailerQuery, setTrailerQuery] = useState<string>('');
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [activePlayback, setActivePlayback] = useState<IptvChannel | null>(null);
  const [selectedSeries, setSelectedSeries] = useState<IptvChannel | null>(null);
  const [episodes, setEpisodes] = useState<SeriesEpisode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState<boolean>(false);
  const [failedPosters, setFailedPosters] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSubTab('catalog');
    setSelectedGroup('ALL');
    setSearch('');
    setActivePlayback(null);
    setSelectedSeries(null);
    setEpisodes([]);
  }, [mode]);

  useEffect(() => {
    if (externalTrailerQuery) {
      setTrailerQuery(externalTrailerQuery);
      setSubTab('trailers');
      onClearExternalTrailerQuery?.();
    }
  }, [externalTrailerQuery, onClearExternalTrailerQuery]);

  const isSeriesSection = mode === 'series';

  const scopedItems = useMemo(
    () => items.filter((i) => i.kind === mode),
    [items, mode]
  );

  const groups = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of scopedItems) {
      map.set(item.group, (map.get(item.group) || 0) + 1);
    }
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }, [scopedItems]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedItems.filter((item) => {
      if (selectedGroup === 'FAVORITES' && !favorites.includes(item.id)) return false;
      if (selectedGroup !== 'ALL' && selectedGroup !== 'FAVORITES' && item.group !== selectedGroup) {
        return false;
      }
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.group.toLowerCase().includes(q);
    });
  }, [scopedItems, selectedGroup, favorites, search]);

  const handleOpenTrailer = (title: string) => {
    setTrailerQuery(title);
    setSubTab('trailers');
  };

  const handleCardClick = async (item: IptvChannel) => {
    if (item.kind === 'movie' || !onLoadSeriesEpisodes || item.url) {
      if (item.kind === 'series' && onLoadSeriesEpisodes && !item.url) {
        setSelectedSeries(item);
        setLoadingEpisodes(true);
        try {
          const eps = await onLoadSeriesEpisodes(item);
          setEpisodes(eps);
        } finally {
          setLoadingEpisodes(false);
        }
        return;
      }
      setActivePlayback(item);
      return;
    }

    setSelectedSeries(item);
    setLoadingEpisodes(true);
    try {
      const eps = await onLoadSeriesEpisodes(item);
      setEpisodes(eps);
    } finally {
      setLoadingEpisodes(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Section Header + Catalog / Trailers Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2.5">
            {isSeriesSection ? (
              <Tv className="h-5 w-5 text-amber-400" />
            ) : (
              <Film className="h-5 w-5 text-amber-400" />
            )}
            <h2 className="text-lg font-semibold text-white">
              {isSeriesSection ? 'TV Series' : 'Movies'}
            </h2>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0F131B] p-1">
            <button
              type="button"
              onClick={() => setSubTab('catalog')}
              className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                subTab === 'catalog'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {isSeriesSection ? <Tv className="h-3.5 w-3.5" /> : <Film className="h-3.5 w-3.5" />}
              <span>
                {isSeriesSection ? 'TV Series' : 'All Movies'} ({scopedItems.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('trailers')}
              className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                subTab === 'trailers'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Clapperboard className="h-3.5 w-3.5" />
              <span>Watch Trailers</span>
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-400">
          <span className="font-mono-nums">{scopedItems.length}</span>{' '}
          {isSeriesSection ? 'TV series in playlist' : 'movies in playlist'}
        </p>
      </div>

      {subTab === 'trailers' ? (
        <TrailerTheaterView
          initialQuery={trailerQuery}
          catalogItems={scopedItems}
          onPlayCatalogItem={(item) => {
            setSubTab('catalog');
            handleCardClick(item);
          }}
        />
      ) : scopedItems.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-[#0F131B] p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-white/5 text-amber-400">
            {isSeriesSection ? <Tv className="h-6 w-6" /> : <Film className="h-6 w-6" />}
          </div>
          <h3 className="mt-4 text-xl font-semibold text-white">
            No {isSeriesSection ? 'TV Series' : 'Movies (VOD)'} in active playlist
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">
            {isSeriesSection
              ? 'Connect an Xtream Codes provider or M3U playlist with TV series, or switch to Watch Trailers to preview any show right now.'
              : 'Connect an Xtream Codes provider or M3U playlist with VOD films, or switch to Watch Trailers to preview any movie right now.'}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenPlaylists}
              className="rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
            >
              Open Playlist Manager
            </button>
            <button
              type="button"
              onClick={() => setSubTab('trailers')}
              className="rounded-lg border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-medium text-white hover:bg-white/10 whitespace-nowrap"
            >
              Watch {isSeriesSection ? 'Show' : 'Movie'} Trailers
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Embedded Active Player Stage */}
          {activePlayback && (
            <div className="space-y-3">
              <HlsVideoPlayer
                channel={activePlayback}
                onClose={() => setActivePlayback(null)}
                streamToken={streamToken}
              />
            </div>
          )}

          {/* Series Episode Drawer */}
          {selectedSeries && (
            <div className="rounded-xl border border-white/10 bg-[#0F131B] p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-4">
                <div>
                  <p className="text-xs font-medium text-amber-400">Series Episodes</p>
                  <h3 className="mt-1 text-xl font-semibold text-white">{selectedSeries.name}</h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenTrailer(selectedSeries.name)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
                  >
                    <Clapperboard className="h-3.5 w-3.5" />
                    <span>Watch Trailer</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSeries(null);
                      setEpisodes([]);
                    }}
                    className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 whitespace-nowrap"
                  >
                    Close Episodes
                  </button>
                </div>
              </div>

              {loadingEpisodes ? (
                <p className="py-6 text-sm text-slate-400">Loading episodes from Xtream server...</p>
              ) : episodes.length === 0 ? (
                <p className="py-6 text-sm text-slate-400">No playable episodes found for this series.</p>
              ) : (
                <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 max-h-72 overflow-y-auto pr-1">
                  {episodes.map((ep) => (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() =>
                        setActivePlayback({
                          id: ep.id,
                          num: ep.episodeNum,
                          name: `${selectedSeries.name} — S${ep.season}E${ep.episodeNum}: ${ep.title}`,
                          group: selectedSeries.group,
                          logo: selectedSeries.logo,
                          url: ep.url,
                          kind: 'series',
                        })
                      }
                      className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 text-left hover:border-amber-500/60 hover:bg-white/[0.04]"
                    >
                      <div className="min-w-0">
                        <p className="font-mono-nums text-xs text-amber-400">
                          Season {ep.season} · Ep {ep.episodeNum}
                        </p>
                        <p className="truncate text-sm font-medium text-white">{ep.title}</p>
                      </div>
                      <Play className="h-4 w-4 shrink-0 text-slate-300" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Filter & Search Bar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedGroup('ALL')}
                className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  selectedGroup === 'ALL'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-[#0F131B] border border-white/10 text-slate-300 hover:text-white'
                }`}
              >
                All ({scopedItems.length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedGroup('FAVORITES')}
                className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  selectedGroup === 'FAVORITES'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-[#0F131B] border border-white/10 text-slate-300 hover:text-white'
                }`}
              >
                Favorites
              </button>
              {groups.slice(0, 12).map((g) => (
                <button
                  key={g.name}
                  type="button"
                  onClick={() => setSelectedGroup(g.name)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    selectedGroup === g.name
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'bg-[#0F131B] border border-white/10 text-slate-300 hover:text-white'
                  }`}
                >
                  {g.name}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-72 shrink-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Search ${isSeriesSection ? 'TV series' : 'movies'}...`}
                className="w-full rounded-lg border border-white/10 bg-[#0F131B] py-2 pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Poster Grid */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {filtered.slice(0, 180).map((item) => {
              const hasPoster = item.logo && !failedPosters[item.id];
              const isFav = favorites.includes(item.id);
              return (
                <div
                  key={item.id}
                  className="group relative overflow-hidden rounded-xl border border-white/10 bg-[#0F131B] transition-transform duration-150 hover:-translate-y-0.5"
                >
                  <button
                    type="button"
                    onClick={() => handleCardClick(item)}
                    className="block w-full text-left"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#151A25]">
                      {hasPoster ? (
                        <img
                          src={item.logo}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          onError={() => setFailedPosters((p) => ({ ...p, [item.id]: true }))}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#19202D] to-[#0D1016] p-4 text-center">
                          {isSeriesSection ? (
                            <Tv className="h-8 w-8 text-slate-500" />
                          ) : (
                            <Film className="h-8 w-8 text-slate-500" />
                          )}
                          <span className="mt-3 line-clamp-3 text-xs font-medium text-slate-300">
                            {item.name}
                          </span>
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />
                      <div className="absolute bottom-3 left-3 right-3">
                        <p className="truncate text-[11px] text-slate-300">{item.group}</p>
                        <h4 className="mt-0.5 line-clamp-2 text-sm font-semibold text-white">
                          {item.name}
                        </h4>
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenTrailer(item.name)}
                    title="Watch Trailer"
                    className="absolute left-2 top-2 inline-flex h-8 items-center gap-1 rounded-lg bg-black/75 px-2.5 text-[11px] font-medium text-amber-300 hover:bg-black/95"
                  >
                    <Clapperboard className="h-3 w-3" />
                    <span>Trailer</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleFavorite(item.id)}
                    aria-label={isFav ? 'Remove favorite' : 'Add favorite'}
                    className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-lg bg-black/65 text-slate-200 hover:bg-black/90"
                  >
                    <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
