import { useEffect, useState } from 'react';
import { ExternalLink, Film, Play, Search } from 'lucide-react';
import type { IptvChannel, TrailerResult } from '../types/coyb';

interface TrailerTheaterViewProps {
  initialQuery?: string;
  catalogItems?: IptvChannel[];
  onPlayCatalogItem?: (item: IptvChannel) => void;
}

const FEATURED_SHOWS = [
  'Severance Season 2',
  'The Last of Us Season 2',
  'Andor Season 2',
  'Dune Part Two',
  'Fallout',
  'Shogun',
  'Slow Horses',
  'The Bear',
];

export function TrailerTheaterView({
  initialQuery = '',
  catalogItems = [],
  onPlayCatalogItem,
}: TrailerTheaterViewProps) {
  const [query, setQuery] = useState(initialQuery || 'Severance Season 2');
  const [trailers, setTrailers] = useState<TrailerResult[]>([]);
  const [activeTrailer, setActiveTrailer] = useState<TrailerResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const searchTrailers = async (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/media/trailer-search?q=${encodeURIComponent(clean)}`);
      const data = (await res.json()) as { trailers?: TrailerResult[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not load trailers.');
      }
      const list = data.trailers || [];
      setTrailers(list);
      setActiveTrailer(list[0] || null);
      if (list.length === 0) {
        setErrorMsg(`No trailers found for "${clean}". Try another show or movie title.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to search trailers.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const target = initialQuery.trim() || 'Severance Season 2';
    setQuery(target);
    searchTrailers(target);
  }, [initialQuery]);

  const matchingCatalogItems = catalogItems
    .filter((item) => {
      const q = query.trim().toLowerCase();
      if (!q) return false;
      return item.name.toLowerCase().includes(q);
    })
    .slice(0, 4);

  return (
    <div className="space-y-6">
      {/* Search Bar & Quick Show Picks */}
      <div className="rounded-xl border border-white/10 bg-[#0F131B] p-6 space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Film className="h-4 w-4 text-amber-400" />
              <h2 className="text-xl font-semibold text-white">Show &amp; Movie Trailer Theater</h2>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Preview official trailers for any series, film, or live broadcast program before you start watching.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              searchTrailers(query);
            }}
            className="flex items-center gap-2"
          >
            <div className="relative flex-1 sm:w-80">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search show or movie trailer..."
                className="w-full rounded-lg border border-white/10 bg-[#090B0F] py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
            >
              {loading ? 'Searching...' : 'Find Trailer'}
            </button>
          </form>
        </div>

        {/* Quick Picks */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs text-slate-400 mr-1">Popular Previews:</span>
          {FEATURED_SHOWS.map((title) => (
            <button
              key={title}
              type="button"
              onClick={() => {
                setQuery(title);
                searchTrailers(title);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                query.toLowerCase() === title.toLowerCase()
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'border border-white/10 bg-[#090B0F] text-slate-300 hover:text-white'
              }`}
            >
              {title}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Main Theater Split */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: 16:9 Trailer Stage */}
        <div className="lg:col-span-8 space-y-4">
          <div className="overflow-hidden rounded-xl border border-white/10 bg-black">
            {activeTrailer ? (
              <div className="aspect-video w-full">
                <iframe
                  key={activeTrailer.videoId}
                  title={activeTrailer.title}
                  src={(() => {
                    try {
                      const u = new URL(activeTrailer.embedUrl);
                      u.searchParams.set('playsinline', '1');
                      if (typeof window !== 'undefined' && window.location.origin) {
                        u.searchParams.set('origin', window.location.origin);
                      }
                      return u.toString();
                    } catch {
                      return activeTrailer.embedUrl;
                    }
                  })()}
                  width="100%"
                  height="100%"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                  allowFullScreen
                  className="h-full w-full border-0"
                />
              </div>
            ) : (
              <div className="flex aspect-video w-full items-center justify-center bg-[#0D1016] text-sm text-slate-400">
                {loading ? 'Loading trailer player...' : 'Search for any show or movie to watch its trailer.'}
              </div>
            )}
          </div>

          {activeTrailer && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/10 bg-[#0F131B] p-4">
              <div className="min-w-0">
                <p className="text-xs text-amber-400">{activeTrailer.author}</p>
                <h3 className="mt-0.5 truncate text-base font-semibold text-white">
                  {activeTrailer.title}
                </h3>
              </div>
              <a
                href={activeTrailer.watchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 whitespace-nowrap shrink-0"
              >
                <span>Open on YouTube</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          )}

          {/* Matching Full Show/Movie in User's IPTV Playlist */}
          {matchingCatalogItems.length > 0 && onPlayCatalogItem && (
            <div className="rounded-xl border border-white/10 bg-[#0F131B] p-4">
              <p className="text-xs font-semibold text-slate-300">
                Available in Your Active Playlist
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {matchingCatalogItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onPlayCatalogItem(item)}
                    className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 text-left hover:border-amber-500/50"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">{item.name}</p>
                      <p className="truncate text-[11px] text-slate-400">{item.group}</p>
                    </div>
                    <Play className="h-4 w-4 shrink-0 text-amber-400" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: Related Trailer Results */}
        <div className="lg:col-span-4 rounded-xl border border-white/10 bg-[#0F131B] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
            <h4 className="text-sm font-semibold text-white">Trailer Results</h4>
            <span className="font-mono-nums text-xs text-slate-400">{trailers.length} clips</span>
          </div>

          {loading ? (
            <div className="space-y-2.5">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-20 animate-pulse rounded-lg border border-white/10 bg-[#090B0F]"
                />
              ))}
            </div>
          ) : (
            <div className="space-y-2.5">
              {trailers.map((tr) => {
                const isActive = activeTrailer?.videoId === tr.videoId;
                return (
                  <button
                    key={tr.videoId}
                    type="button"
                    onClick={() => setActiveTrailer(tr)}
                    className={`flex w-full items-center gap-3 rounded-lg border p-2 text-left transition-colors ${
                      isActive
                        ? 'border-amber-500/60 bg-amber-500/10'
                        : 'border-white/10 bg-[#090B0F] hover:border-white/25'
                    }`}
                  >
                    <div className="relative h-16 w-28 shrink-0 overflow-hidden rounded bg-[#161B24]">
                      <img
                        src={tr.thumbnail}
                        alt={tr.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-xs font-semibold text-white">{tr.title}</p>
                      <p className="mt-1 truncate text-[11px] text-slate-400">{tr.author}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
