import { useState } from 'react';
import { Check, FolderOpen, Link2, Plus, RefreshCw, Server, Trash2, Upload } from 'lucide-react';
import type { IptvChannel, PlaylistProfile } from '../types/coyb';
import { formatUnixDate } from '../utils/mediaParsers';

interface PlaylistManagerProps {
  playlists: PlaylistProfile[];
  activePlaylistId: string | null;
  isBusy: boolean;
  statusMessage: string | null;
  errorMessage: string | null;
  onAddXtream: (input: { name: string; serverUrl: string; username: string; password: string }) => Promise<void>;
  onAddM3uUrl: (input: { name: string; m3uUrl: string }) => Promise<void>;
  onAddM3uText: (input: { name: string; content: string }) => Promise<void>;
  onLoadDemo: () => Promise<void>;
  onSelectPlaylist: (id: string) => Promise<void>;
  onRefreshPlaylist: (profile: PlaylistProfile) => Promise<void>;
  onDeletePlaylist: (id: string) => void;
  channels: IptvChannel[];
}

export function PlaylistManager({
  playlists,
  activePlaylistId,
  isBusy,
  statusMessage,
  errorMessage,
  onAddXtream,
  onAddM3uUrl,
  onAddM3uText,
  onLoadDemo,
  onSelectPlaylist,
  onRefreshPlaylist,
  onDeletePlaylist,
  channels,
}: PlaylistManagerProps) {
  const [mode, setMode] = useState<'xtream' | 'm3u_url' | 'm3u_file'>('xtream');

  // Xtream form state
  const [xtName, setXtName] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // M3U URL form state
  const [m3uName, setM3uName] = useState('');
  const [m3uUrl, setM3uUrl] = useState('');

  // M3U File/Paste form state
  const [fileName, setFileName] = useState('');
  const [rawM3u, setRawM3u] = useState('');

  const handleServerUrlChange = (rawValue: string) => {
    setServerUrl(rawValue);
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
      ? trimmed
      : `http://${trimmed}`;
    try {
      const parsed = new URL(candidate);
      const u = parsed.searchParams.get('username');
      const p = parsed.searchParams.get('password');
      if (u && p) {
        const cleanPath = parsed.pathname
          .replace(/\/+$/, '')
          .replace(/\/(player_api\.php|get\.php|xmltv\.php|panel_api\.php|c)$/i, '');
        setServerUrl(`${parsed.origin}${cleanPath}`);
        if (!username.trim()) setUsername(u);
        if (!password.trim()) setPassword(p);
      }
    } catch {
      // Allow partial typing
    }
  };

  const handleXtreamSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = serverUrl.trim();
    if (!raw || !username.trim() || !password.trim()) return;
    const normalized = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) ? raw : `http://${raw}`;
    let fallbackName = 'Xtream Playlist';
    try {
      fallbackName = new URL(normalized).hostname || fallbackName;
    } catch {
      fallbackName = raw;
    }
    await onAddXtream({
      name: xtName.trim() || fallbackName,
      serverUrl: normalized,
      username: username.trim(),
      password: password.trim(),
    });
  };

  const handleM3uUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!m3uUrl.trim()) return;
    await onAddM3uUrl({
      name: m3uName.trim() || 'M3U Playlist',
      m3uUrl: m3uUrl.trim(),
    });
  };

  const handleM3uFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!fileName) setFileName(file.name.replace(/\.(m3u8?|txt)$/i, ''));
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawM3u(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleM3uTextSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawM3u.trim()) return;
    await onAddM3uText({
      name: fileName.trim() || 'Local M3U Playlist',
      content: rawM3u,
    });
  };

  return (
    <div className="space-y-8">
      {/* Header Row */}
      <div className="flex flex-col gap-4 border-b border-white/10 pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-white">Playlist &amp; Xtream Manager</h2>
          <p className="mt-1 text-sm text-slate-400">
            Connect Xtream Codes API credentials, M3U/M3U8 playlist links, or local playlist files. Saved locally to your device.
          </p>
        </div>

        <button
          type="button"
          onClick={onLoadDemo}
          disabled={isBusy}
          className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#12161F] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-[#191F2C] disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5 text-amber-400" />
          <span>Load Free Public Demo Channels</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {errorMessage && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {errorMessage}
        </div>
      )}
      {statusMessage && !errorMessage && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {statusMessage}
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-12">
        {/* Left: Add New Source */}
        <div className="lg:col-span-7">
          <div className="rounded-xl border border-white/10 bg-[#0F131B] p-6">
            {/* Segmented Mode Tabs */}
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#090B0F] p-1 border border-white/5">
              <button
                type="button"
                onClick={() => setMode('xtream')}
                className={`flex-1 inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                  mode === 'xtream' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Server className="h-3.5 w-3.5" />
                <span>Xtream Codes API</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('m3u_url')}
                className={`flex-1 inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                  mode === 'm3u_url' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>M3U / M3U8 URL</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('m3u_file')}
                className={`flex-1 inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                  mode === 'm3u_file' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Upload / Paste M3U</span>
              </button>
            </div>

            {mode === 'xtream' && (
              <form onSubmit={handleXtreamSubmit} className="mt-6 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300">Playlist Name</label>
                  <input
                    type="text"
                    value={xtName}
                    onChange={(e) => setXtName(e.target.value)}
                    placeholder="Living Room TV"
                    className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300">Server URL (Host &amp; Port)</label>
                  <input
                    type="text"
                    required
                    value={serverUrl}
                    onChange={(e) => handleServerUrlChange(e.target.value)}
                    placeholder="http://portal.provider.com:8080"
                    className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Accepts host:port, http:// portal URL, or a full get.php / player_api.php link (auto-fills username &amp; password).
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-300">Username</label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="username"
                      className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300">Password</label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                </div>
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
                  >
                    {isBusy ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin" />
                        <span>Connecting Xtream Server...</span>
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4" />
                        <span>Connect &amp; Load Playlist</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}

            {mode === 'm3u_url' && (
              <form onSubmit={handleM3uUrlSubmit} className="mt-6 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300">Playlist Name</label>
                  <input
                    type="text"
                    value={m3uName}
                    onChange={(e) => setM3uName(e.target.value)}
                    placeholder="My M3U Lineup"
                    className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300">M3U / M3U8 Playlist URL</label>
                  <input
                    type="url"
                    required
                    value={m3uUrl}
                    onChange={(e) => setM3uUrl(e.target.value)}
                    placeholder="https://example.com/get.php?username=...&type=m3u_plus"
                    className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
                  >
                    {isBusy ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin" />
                        <span>Parsing M3U URL...</span>
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4" />
                        <span>Import M3U Playlist</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}

            {mode === 'm3u_file' && (
              <form onSubmit={handleM3uTextSubmit} className="mt-6 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-300">Playlist Name</label>
                    <input
                      type="text"
                      value={fileName}
                      onChange={(e) => setFileName(e.target.value)}
                      placeholder="Custom File Lineup"
                      className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300">Choose .m3u / .m3u8 File</label>
                    <label className="mt-1.5 flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 text-sm text-slate-300 hover:border-amber-500/60">
                      <FolderOpen className="h-4 w-4 text-amber-400 shrink-0" />
                      <span className="truncate">Select file from device</span>
                      <input
                        type="file"
                        accept=".m3u,.m3u8,.txt"
                        onChange={handleM3uFileUpload}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300">Or Paste #EXTM3U Content</label>
                  <textarea
                    rows={5}
                    required
                    value={rawM3u}
                    onChange={(e) => setRawM3u(e.target.value)}
                    placeholder="#EXTM3U&#10;#EXTINF:-1 group-title=&quot;News&quot;,Channel Name&#10;https://stream.example.com/live.m3u8"
                    className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] p-3 font-mono text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isBusy}
                  className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  <span>Parse &amp; Save Playlist</span>
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Right: Saved Playlists List */}
        <div className="lg:col-span-5">
          <div className="rounded-xl border border-white/10 bg-[#0F131B] p-6">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-semibold text-white">Saved Playlists</h3>
              <span className="font-mono-nums text-xs text-slate-400">{playlists.length} saved</span>
            </div>

            {playlists.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-sm text-slate-300">No playlists saved yet.</p>
                <p className="mt-1 text-xs text-slate-500">
                  Add an Xtream Codes login or M3U link on the left, or load the public demo channels.
                </p>
              </div>
            ) : (
              <div className="mt-4 divide-y divide-white/10">
                {playlists.map((pl) => {
                  const isActive = pl.id === activePlaylistId;
                  return (
                    <div key={pl.id} className="py-3.5 first:pt-0 last:pb-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-white">{pl.name}</span>
                            {isActive && (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-400">
                                <Check className="h-3.5 w-3.5" />
                                Active
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
                            <span>{pl.type === 'xtream' ? 'Xtream API' : pl.type === 'm3u_url' ? 'M3U URL' : 'Local M3U'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-nums">
                              {isActive ? channels.length : (pl.channelCount ?? 0)} items
                            </span>
                            {pl.expDate && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Exp {formatUnixDate(pl.expDate)}</span>
                              </>
                            )}
                            {pl.maxConnections && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-nums">
                                  {pl.activeConnections ?? '0'}/{pl.maxConnections} conn
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => onSelectPlaylist(pl.id)}
                              disabled={isBusy}
                              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15 whitespace-nowrap"
                            >
                              Activate
                            </button>
                          )}
                          {pl.type !== 'm3u_file' && (
                            <button
                              type="button"
                              onClick={() => onRefreshPlaylist(pl)}
                              disabled={isBusy}
                              title="Refresh playlist"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:bg-white/10 hover:text-white"
                            >
                              <RefreshCw className={`h-3.5 w-3.5 ${isBusy && isActive ? 'animate-spin' : ''}`} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeletePlaylist(pl.id)}
                            title="Remove playlist"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
