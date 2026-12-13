import type { MusicProvider } from '../types/coyb';

export function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseSpotifyEmbedUrl(rawInput: string): string | null {
  const input = rawInput.trim();
  // Handle spotify:playlist:ID URI format
  const uriMatch = input.match(/^spotify:(track|album|playlist|artist|episode|show):([a-zA-Z0-9]+)$/i);
  if (uriMatch) {
    const type = uriMatch[1].toLowerCase();
    const id = uriMatch[2];
    return `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`;
  }

  try {
    const parsed = new URL(input);
    if (parsed.hostname.toLowerCase() !== 'open.spotify.com') return null;
    // Strip optional intl-xx prefix like /intl-en/playlist/xxx
    const cleanedPath = parsed.pathname.replace(/^\/intl-[a-zA-Z-]+/, '');
    const match = cleanedPath.match(/^\/(track|album|playlist|artist|episode|show)\/([a-zA-Z0-9]+)/);
    if (!match) return null;
    return `https://open.spotify.com/embed/${match[1]}/${match[2]}?utm_source=generator&theme=0`;
  } catch {
    return null;
  }
}

export function parseYouTubeEmbedUrl(rawInput: string): string | null {
  const input = rawInput.trim();
  try {
    const parsed = new URL(input);
    const host = parsed.hostname.toLowerCase();
    const isYt =
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtu.be';

    if (!isYt) return null;

    const listId = parsed.searchParams.get('list');
    const videoId = parsed.searchParams.get('v');

    if (host === 'youtu.be') {
      const id = parsed.pathname.replace(/^\//, '').split('/')[0];
      if (!id) return null;
      return listId
        ? `https://www.youtube.com/embed/${id}?list=${encodeURIComponent(listId)}&autoplay=1&rel=0`
        : `https://www.youtube.com/embed/${id}?autoplay=1&rel=0`;
    }

    if (parsed.pathname === '/playlist' && listId) {
      return `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(listId)}&autoplay=1&rel=0`;
    }

    if (videoId) {
      return listId
        ? `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?list=${encodeURIComponent(listId)}&autoplay=1&rel=0`
        : `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0`;
    }

    const shortsOrEmbed = parsed.pathname.match(/^\/(shorts|embed|live)\/([a-zA-Z0-9_-]+)/);
    if (shortsOrEmbed) {
      return `https://www.youtube.com/embed/${shortsOrEmbed[2]}?autoplay=1&rel=0`;
    }

    return null;
  } catch {
    return null;
  }
}

export function parseSoundCloudEmbedUrl(rawInput: string): string | null {
  try {
    const parsed = new URL(rawInput.trim());
    const host = parsed.hostname.toLowerCase();
    if (host !== 'soundcloud.com' && host !== 'www.soundcloud.com') return null;
    return `https://w.soundcloud.com/player/?url=${encodeURIComponent(parsed.toString())}&color=%23f59e0b&auto_play=true&hide_related=false&show_comments=false&show_user=true&show_reposts=false&show_teaser=true&visual=true`;
  } catch {
    return null;
  }
}

export function parseMixcloudEmbedUrl(rawInput: string): string | null {
  try {
    const parsed = new URL(rawInput.trim());
    const host = parsed.hostname.toLowerCase();
    if (host !== 'mixcloud.com' && host !== 'www.mixcloud.com') return null;
    const feedPath = parsed.pathname.endsWith('/') ? parsed.pathname : `${parsed.pathname}/`;
    if (feedPath === '/') return null;
    return `https://www.mixcloud.com/widget/iframe/?hide_cover=1&feed=${encodeURIComponent(feedPath)}`;
  } catch {
    return null;
  }
}

export function detectMusicProvider(rawInput: string): {
  provider: MusicProvider;
  embedUrl?: string;
  normalizedUrl: string;
} | null {
  const trimmed = rawInput.trim();
  const spotify = parseSpotifyEmbedUrl(trimmed);
  if (spotify) {
    let normalized = trimmed;
    const uriMatch = trimmed.match(/^spotify:(track|album|playlist|artist|episode|show):([a-zA-Z0-9]+)$/i);
    if (uriMatch) {
      normalized = `https://open.spotify.com/${uriMatch[1].toLowerCase()}/${uriMatch[2]}`;
    }
    return { provider: 'spotify', embedUrl: spotify, normalizedUrl: normalized };
  }

  const youtube = parseYouTubeEmbedUrl(trimmed);
  if (youtube) {
    return { provider: 'youtube', embedUrl: youtube, normalizedUrl: trimmed };
  }

  const soundcloud = parseSoundCloudEmbedUrl(trimmed);
  if (soundcloud) {
    return { provider: 'soundcloud', embedUrl: soundcloud, normalizedUrl: trimmed };
  }

  const mixcloud = parseMixcloudEmbedUrl(trimmed);
  if (mixcloud) {
    return { provider: 'mixcloud', embedUrl: mixcloud, normalizedUrl: trimmed };
  }

  if (isValidHttpUrl(trimmed)) {
    return { provider: 'direct', normalizedUrl: trimmed };
  }

  return null;
}

export function formatUnixDate(unixSeconds?: string | number): string {
  if (!unixSeconds) return 'Unlimited';
  const num = Number(unixSeconds);
  if (Number.isNaN(num) || num <= 0) return 'Unlimited';
  const d = new Date(num * 1000);
  if (Number.isNaN(d.getTime())) return 'Unlimited';
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
