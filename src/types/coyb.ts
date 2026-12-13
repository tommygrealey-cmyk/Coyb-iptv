export type AppSection = 'live' | 'sports' | 'movies' | 'series' | 'music' | 'playlists' | 'downloader';

export type PlaylistType = 'xtream' | 'm3u_url' | 'm3u_file';

export interface PlaylistProfile {
  id: string;
  name: string;
  type: PlaylistType;
  serverUrl?: string;
  username?: string;
  password?: string;
  m3uUrl?: string;
  epgUrl?: string;
  addedAt: string;
  accountStatus?: string;
  expDate?: string;
  maxConnections?: string;
  activeConnections?: string;
  channelCount?: number;
}

export interface EpgProgram {
  id: string;
  channelId: string;
  title: string;
  subTitle?: string;
  description?: string;
  category?: string;
  episodeNum?: string;
  icon?: string;
  rating?: string;
  startMs: number;
  endMs: number;
}

export interface IptvChannel {
  id: string;
  num: number;
  name: string;
  group: string;
  categoryId?: string;
  logo: string;
  url: string;
  tvgId?: string;
  kind: 'live' | 'movie' | 'series';
  streamId?: number | string;
  rating?: string;
  plot?: string;
  youtubeTrailer?: string;
  containerExtension?: string;
  epgCurrent?: {
    title: string;
    start: string;
    end: string;
    description?: string;
  };
}

export interface SeriesEpisode {
  id: string;
  episodeNum: number;
  title: string;
  season: number;
  url: string;
  duration?: string;
  plot?: string;
}

export interface TrailerResult {
  videoId: string;
  title: string;
  author: string;
  thumbnail: string;
  embedUrl: string;
  watchUrl: string;
}

export type MusicProvider = 'spotify' | 'youtube' | 'soundcloud' | 'mixcloud' | 'radio' | 'direct';

export type OAuthMusicProvider = 'spotify' | 'youtube' | 'soundcloud' | 'mixcloud';

export interface MusicAccountProviderStatus {
  provider: OAuthMusicProvider;
  configured: boolean;
  connected: boolean;
  redirectUri: string;
  profile?: {
    name: string;
    handle?: string;
    avatar?: string;
    profileUrl?: string;
  };
}

export interface MusicAccountEntry {
  id: string;
  provider: OAuthMusicProvider;
  kind: 'playlist' | 'track' | 'mix' | 'video';
  title: string;
  subtitle: string;
  sourceUrl: string;
  embedUrl: string;
  thumbnail?: string;
}

export interface MusicItem {
  id: string;
  provider: MusicProvider;
  title: string;
  subtitle: string;
  sourceUrl: string;
  embedUrl?: string;
  thumbnail?: string;
  addedAt: string;
}

export interface RadioStation {
  id: string;
  name: string;
  url: string;
  favicon: string;
  country: string;
  tags: string;
  bitrate: number;
  codec: string;
}

export interface DownloaderCode {
  code: string;
  label: string;
  targetUrl: string;
  createdAt: string;
}
