import crypto from 'node:crypto';
import type { Request, Response } from 'express';

export type OAuthMusicProvider = 'spotify' | 'youtube' | 'soundcloud' | 'mixcloud';

export const MUSIC_PROVIDERS: OAuthMusicProvider[] = [
  'spotify',
  'youtube',
  'soundcloud',
  'mixcloud',
];

export const MUSIC_STATE_COOKIE = 'coyb_oauth_state_nonce';
export const MUSIC_SESSION_COOKIE = 'coyb_music_session';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 2000;

interface PendingOAuthState {
  provider: OAuthMusicProvider;
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

export interface ProviderProfile {
  name: string;
  handle?: string;
  avatar?: string;
  profileUrl?: string;
}

interface ProviderTokenData {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  profile?: ProviderProfile;
}

interface MusicSessionEntry {
  providers: Partial<Record<OAuthMusicProvider, ProviderTokenData>>;
  expiresAt: number;
}

export interface MusicAccountEntryOut {
  id: string;
  provider: OAuthMusicProvider;
  kind: 'playlist' | 'track' | 'mix' | 'video';
  title: string;
  subtitle: string;
  sourceUrl: string;
  embedUrl: string;
  thumbnail?: string;
}

const globalStore = globalThis as typeof globalThis & {
  __coybMusicPendingStates?: Map<string, PendingOAuthState>;
  __coybMusicSessions?: Map<string, MusicSessionEntry>;
};

const pendingStates = (globalStore.__coybMusicPendingStates ??= new Map());
const sessions = (globalStore.__coybMusicSessions ??= new Map());

export function isOAuthMusicProvider(val: string): val is OAuthMusicProvider {
  return (
    val === 'spotify' ||
    val === 'youtube' ||
    val === 'soundcloud' ||
    val === 'mixcloud'
  );
}

export function getAppUrl(): string {
  const raw = process.env['APP_URL'];
  if (raw && !raw.includes('MY_APP_URL')) {
    return raw.trim().replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

export function getRedirectUri(provider: OAuthMusicProvider): string {
  return `${getAppUrl()}/auth/${provider}/callback`;
}

export function isAllowedCookieOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  try {
    return new URL(originHeader).origin === new URL(getAppUrl()).origin;
  } catch {
    return false;
  }
}

export function getProviderCredentials(provider: OAuthMusicProvider): {
  clientId: string;
  clientSecret: string;
} {
  switch (provider) {
    case 'spotify':
      return {
        clientId: (process.env['SPOTIFY_CLIENT_ID'] || '').trim(),
        clientSecret: (process.env['SPOTIFY_CLIENT_SECRET'] || '').trim(),
      };
    case 'youtube':
      return {
        clientId: (process.env['YOUTUBE_CLIENT_ID'] || '').trim(),
        clientSecret: (process.env['YOUTUBE_CLIENT_SECRET'] || '').trim(),
      };
    case 'soundcloud':
      return {
        clientId: (process.env['SOUNDCLOUD_CLIENT_ID'] || '').trim(),
        clientSecret: (process.env['SOUNDCLOUD_CLIENT_SECRET'] || '').trim(),
      };
    case 'mixcloud':
      return {
        clientId: (process.env['MIXCLOUD_CLIENT_ID'] || '').trim(),
        clientSecret: (process.env['MIXCLOUD_CLIENT_SECRET'] || '').trim(),
      };
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Base64Url(value: string): string {
  return crypto
    .createHash('sha256')
    .update(value, 'utf8')
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function createOAuthState(provider: OAuthMusicProvider): {
  state: string;
  nonce: string;
  codeChallenge: string;
} {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = sha256Base64Url(codeVerifier);

  pendingStates.set(state, {
    provider,
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce, codeChallenge };
}

export function consumeOAuthState(
  provider: OAuthMusicProvider,
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: boolean; codeVerifier?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState); // Single-use

  if (entry.provider !== provider || entry.expiresAt <= Date.now()) {
    return { valid: false };
  }

  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return { valid: false };
  }

  return { valid: true, codeVerifier: entry.codeVerifier };
}

function pruneSessions(): void {
  const now = Date.now();
  for (const [k, v] of sessions.entries()) {
    if (v.expiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
}

export function getOrCreateSession(sessionId: string | undefined): {
  sessionId: string;
  session: MusicSessionEntry;
} {
  pruneSessions();
  if (sessionId) {
    const existing = sessions.get(sessionId);
    if (existing && existing.expiresAt > Date.now()) {
      return { sessionId, session: existing };
    }
  }
  const freshId = crypto.randomBytes(32).toString('hex');
  const entry: MusicSessionEntry = {
    providers: {},
    expiresAt: Date.now() + SESSION_TTL_MS,
  };
  sessions.set(freshId, entry);
  return { sessionId: freshId, session: entry };
}

export function readSession(sessionId: string | undefined): MusicSessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function renderOAuthCallbackHtml(
  provider: OAuthMusicProvider,
  success: boolean,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider }
    : { type: 'OAUTH_AUTH_ERROR', provider, error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Account connected to Coyb IPTV. This window will close automatically.'
    : errorMessage || 'Authentication could not be completed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Coyb IPTV Account Connection</title>
    <style>
      body { font-family: system-ui, sans-serif; background: #090B0F; color: #F4F6F8; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
      p { max-width: 420px; line-height: 1.5; font-size: 14px; color: #CBD5E1; }
    </style>
  </head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/?tab=music';
        }
      })();
    </script>
    <p>${statusText.replace(/[<>&]/g, '')}</p>
  </body>
</html>`;
}

export function buildAuthorizeUrl(
  provider: OAuthMusicProvider,
  state: string,
  codeChallenge: string
): string {
  const { clientId } = getProviderCredentials(provider);
  const redirectUri = getRedirectUri(provider);

  switch (provider) {
    case 'spotify': {
      const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        state,
        scope:
          'user-read-private user-read-email playlist-read-private playlist-read-collaborative user-library-read',
        code_challenge_method: 'S256',
        code_challenge: codeChallenge,
        show_dialog: 'true',
      });
      return `https://accounts.spotify.com/authorize?${params.toString()}`;
    }
    case 'youtube': {
      const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        state,
        scope:
          'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/userinfo.profile',
        access_type: 'offline',
        prompt: 'consent',
        code_challenge_method: 'S256',
        code_challenge: codeChallenge,
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    }
    case 'soundcloud': {
      const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        state,
        code_challenge_method: 'S256',
        code_challenge: codeChallenge,
      });
      return `https://secure.soundcloud.com/authorize?${params.toString()}`;
    }
    case 'mixcloud': {
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        state,
      });
      return `https://www.mixcloud.com/oauth/authorize?${params.toString()}`;
    }
  }
}

export async function exchangeCodeAndFetchProfile(
  provider: OAuthMusicProvider,
  code: string,
  codeVerifier: string
): Promise<ProviderTokenData> {
  const { clientId, clientSecret } = getProviderCredentials(provider);
  if (!clientId || !clientSecret) {
    throw new Error(`${provider.toUpperCase()} client credentials are not configured.`);
  }
  const redirectUri = getRedirectUri(provider);

  if (provider === 'spotify') {
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const tokRes = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }),
    });
    const tokJson = (await tokRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error_description?: string;
      error?: string;
    };
    if (!tokRes.ok || !tokJson.access_token) {
      throw new Error(tokJson.error_description || tokJson.error || 'Spotify token exchange failed');
    }

    const meRes = await fetch('https://api.spotify.com/v1/me', {
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${tokJson.access_token}` },
    });
    let profile: ProviderProfile = { name: 'Spotify Account' };
    if (meRes.ok) {
      const me = (await meRes.json()) as {
        display_name?: string;
        id?: string;
        images?: Array<{ url?: string }>;
        external_urls?: { spotify?: string };
      };
      profile = {
        name: me.display_name || me.id || 'Spotify User',
        handle: me.id,
        avatar: me.images?.[0]?.url,
        profileUrl: me.external_urls?.spotify,
      };
    }

    return {
      accessToken: tokJson.access_token,
      refreshToken: tokJson.refresh_token,
      expiresAt: tokJson.expires_in ? Date.now() + tokJson.expires_in * 1000 : undefined,
      profile,
    };
  }

  if (provider === 'youtube') {
    const tokRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }),
    });
    const tokJson = (await tokRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error_description?: string;
      error?: string;
    };
    if (!tokRes.ok || !tokJson.access_token) {
      throw new Error(tokJson.error_description || tokJson.error || 'YouTube token exchange failed');
    }

    let profile: ProviderProfile = { name: 'YouTube Account' };
    try {
      const chRes = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
        {
          signal: AbortSignal.timeout(10000),
          headers: { Authorization: `Bearer ${tokJson.access_token}` },
        }
      );
      if (chRes.ok) {
        const chData = (await chRes.json()) as {
          items?: Array<{
            id?: string;
            snippet?: {
              title?: string;
              customUrl?: string;
              thumbnails?: { default?: { url?: string } };
            };
          }>;
        };
        const first = chData.items?.[0];
        if (first?.snippet?.title) {
          profile = {
            name: first.snippet.title,
            handle: first.snippet.customUrl,
            avatar: first.snippet.thumbnails?.default?.url,
            profileUrl: first.id ? `https://www.youtube.com/channel/${first.id}` : undefined,
          };
        }
      }
      if (profile.name === 'YouTube Account') {
        const uRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
          signal: AbortSignal.timeout(8000),
          headers: { Authorization: `Bearer ${tokJson.access_token}` },
        });
        if (uRes.ok) {
          const u = (await uRes.json()) as { name?: string; picture?: string };
          if (u.name) profile = { name: u.name, avatar: u.picture };
        }
      }
    } catch {
      // Fallback profile
    }

    return {
      accessToken: tokJson.access_token,
      refreshToken: tokJson.refresh_token,
      expiresAt: tokJson.expires_in ? Date.now() + tokJson.expires_in * 1000 : undefined,
      profile,
    };
  }

  if (provider === 'soundcloud') {
    const tokRes = await fetch('https://secure.soundcloud.com/oauth/token', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
        code,
      }),
    });
    const tokJson = (await tokRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error_description?: string;
      error?: string;
    };
    if (!tokRes.ok || !tokJson.access_token) {
      throw new Error(tokJson.error_description || tokJson.error || 'SoundCloud token exchange failed');
    }

    let profile: ProviderProfile = { name: 'SoundCloud Account' };
    try {
      const meRes = await fetch('https://api.soundcloud.com/me', {
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: `OAuth ${tokJson.access_token}`,
          Accept: 'application/json',
        },
      });
      if (meRes.ok) {
        const me = (await meRes.json()) as {
          username?: string;
          full_name?: string;
          permalink?: string;
          avatar_url?: string;
          permalink_url?: string;
        };
        profile = {
          name: me.full_name || me.username || 'SoundCloud User',
          handle: me.permalink || me.username,
          avatar: me.avatar_url,
          profileUrl: me.permalink_url,
        };
      }
    } catch {
      // Fallback profile
    }

    return {
      accessToken: tokJson.access_token,
      refreshToken: tokJson.refresh_token,
      expiresAt: tokJson.expires_in ? Date.now() + tokJson.expires_in * 1000 : undefined,
      profile,
    };
  }

  // Mixcloud OAuth
  const tokParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    client_secret: clientSecret,
    code,
  });
  const tokRes = await fetch(`https://www.mixcloud.com/oauth/access_token?${tokParams.toString()}`, {
    method: 'GET',
    signal: AbortSignal.timeout(12000),
    headers: { Accept: 'application/json' },
  });
  const tokJson = (await tokRes.json()) as {
    access_token?: string;
    error?: { message?: string } | string;
  };
  if (!tokRes.ok || !tokJson.access_token) {
    const errMsg =
      typeof tokJson.error === 'string'
        ? tokJson.error
        : tokJson.error?.message || 'Mixcloud token exchange failed';
    throw new Error(errMsg);
  }

  let profile: ProviderProfile = { name: 'Mixcloud Account' };
  try {
    const meRes = await fetch(
      `https://api.mixcloud.com/me/?access_token=${encodeURIComponent(tokJson.access_token)}`,
      { signal: AbortSignal.timeout(10000) }
    );
    if (meRes.ok) {
      const me = (await meRes.json()) as {
        name?: string;
        username?: string;
        url?: string;
        pictures?: { medium?: string; thumbnail?: string };
      };
      profile = {
        name: me.name || me.username || 'Mixcloud DJ',
        handle: me.username,
        avatar: me.pictures?.medium || me.pictures?.thumbnail,
        profileUrl: me.url,
      };
    }
  } catch {
    // Fallback profile
  }

  return {
    accessToken: tokJson.access_token,
    profile,
  };
}

export async function fetchProviderAccountLibrary(
  provider: OAuthMusicProvider,
  tokenData: ProviderTokenData
): Promise<MusicAccountEntryOut[]> {
  const token = tokenData.accessToken;

  if (provider === 'spotify') {
    const out: MusicAccountEntryOut[] = [];
    const [plRes, trRes] = await Promise.all([
      fetch('https://api.spotify.com/v1/me/playlists?limit=25', {
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch('https://api.spotify.com/v1/me/tracks?limit=20', {
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${token}` },
      }),
    ]);

    if (plRes.status === 401) {
      throw new Error('Spotify session expired. Please sign in again.');
    }

    if (plRes.ok) {
      const plJson = (await plRes.json()) as {
        items?: Array<{
          id?: string;
          name?: string;
          owner?: { display_name?: string };
          tracks?: { total?: number };
          images?: Array<{ url?: string }>;
          external_urls?: { spotify?: string };
        }>;
      };
      for (const pl of plJson.items || []) {
        if (!pl?.id || !pl.name) continue;
        out.push({
          id: `sp-pl-${pl.id}`,
          provider: 'spotify',
          kind: 'playlist',
          title: pl.name,
          subtitle: `${pl.owner?.display_name || 'Playlist'} · ${pl.tracks?.total ?? 0} tracks`,
          sourceUrl: pl.external_urls?.spotify || `https://open.spotify.com/playlist/${pl.id}`,
          embedUrl: `https://open.spotify.com/embed/playlist/${pl.id}?utm_source=generator&theme=0`,
          thumbnail: pl.images?.[0]?.url,
        });
      }
    }

    if (trRes.ok) {
      const trJson = (await trRes.json()) as {
        items?: Array<{
          track?: {
            id?: string;
            name?: string;
            artists?: Array<{ name?: string }>;
            album?: { images?: Array<{ url?: string }> };
            external_urls?: { spotify?: string };
          };
        }>;
      };
      for (const row of trJson.items || []) {
        const t = row.track;
        if (!t?.id || !t.name) continue;
        const artistLine = (t.artists || []).map((a) => a.name).filter(Boolean).join(', ');
        out.push({
          id: `sp-tr-${t.id}`,
          provider: 'spotify',
          kind: 'track',
          title: t.name,
          subtitle: artistLine || 'Liked Song',
          sourceUrl: t.external_urls?.spotify || `https://open.spotify.com/track/${t.id}`,
          embedUrl: `https://open.spotify.com/embed/track/${t.id}?utm_source=generator&theme=0`,
          thumbnail: t.album?.images?.[0]?.url,
        });
      }
    }
    return out;
  }

  if (provider === 'youtube') {
    const out: MusicAccountEntryOut[] = [];
    const [plRes, likedRes] = await Promise.all([
      fetch(
        'https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=25',
        {
          signal: AbortSignal.timeout(10000),
          headers: { Authorization: `Bearer ${token}` },
        }
      ),
      fetch(
        'https://www.googleapis.com/youtube/v3/videos?part=snippet&myRating=like&maxResults=20',
        {
          signal: AbortSignal.timeout(10000),
          headers: { Authorization: `Bearer ${token}` },
        }
      ),
    ]);

    if (plRes.status === 401) {
      throw new Error('YouTube session expired. Please sign in again.');
    }

    if (plRes.ok) {
      const plData = (await plRes.json()) as {
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
            channelTitle?: string;
            thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
          };
          contentDetails?: { itemCount?: number };
        }>;
      };
      for (const pl of plData.items || []) {
        if (!pl.id || !pl.snippet?.title) continue;
        out.push({
          id: `yt-pl-${pl.id}`,
          provider: 'youtube',
          kind: 'playlist',
          title: pl.snippet.title,
          subtitle: `${pl.snippet.channelTitle || 'YouTube'} · ${pl.contentDetails?.itemCount ?? 0} videos`,
          sourceUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(pl.id)}`,
          embedUrl: `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(pl.id)}&autoplay=1&rel=0`,
          thumbnail: pl.snippet.thumbnails?.medium?.url || pl.snippet.thumbnails?.default?.url,
        });
      }
    }

    if (likedRes.ok) {
      const lkData = (await likedRes.json()) as {
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
            channelTitle?: string;
            thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
          };
        }>;
      };
      for (const v of lkData.items || []) {
        if (!v.id || !v.snippet?.title) continue;
        out.push({
          id: `yt-v-${v.id}`,
          provider: 'youtube',
          kind: 'video',
          title: v.snippet.title,
          subtitle: `${v.snippet.channelTitle || 'Liked Video'} · YouTube`,
          sourceUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`,
          embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(v.id)}?autoplay=1&rel=0`,
          thumbnail: v.snippet.thumbnails?.medium?.url || v.snippet.thumbnails?.default?.url,
        });
      }
    }

    return out;
  }

  if (provider === 'soundcloud') {
    const out: MusicAccountEntryOut[] = [];
    const headers = {
      Authorization: `OAuth ${token}`,
      Accept: 'application/json',
    };
    const [plRes, likesRes] = await Promise.all([
      fetch('https://api.soundcloud.com/me/playlists?limit=20', {
        signal: AbortSignal.timeout(10000),
        headers,
      }),
      fetch('https://api.soundcloud.com/me/likes/tracks?limit=20', {
        signal: AbortSignal.timeout(10000),
        headers,
      }),
    ]);

    if (plRes.status === 401) {
      throw new Error('SoundCloud session expired. Please sign in again.');
    }

    if (plRes.ok) {
      const plArr = (await plRes.json()) as Array<{
        id?: number;
        title?: string;
        permalink_url?: string;
        artwork_url?: string;
        track_count?: number;
        user?: { username?: string };
      }>;
      if (Array.isArray(plArr)) {
        for (const pl of plArr) {
          if (!pl.permalink_url || !pl.title) continue;
          out.push({
            id: `sc-pl-${pl.id || pl.title}`,
            provider: 'soundcloud',
            kind: 'playlist',
            title: pl.title,
            subtitle: `${pl.user?.username || 'Playlist'} · ${pl.track_count ?? 0} tracks`,
            sourceUrl: pl.permalink_url,
            embedUrl: `https://w.soundcloud.com/player/?url=${encodeURIComponent(pl.permalink_url)}&color=%23f59e0b&auto_play=true&visual=true`,
            thumbnail: pl.artwork_url || undefined,
          });
        }
      }
    }

    if (likesRes.ok) {
      const trArr = (await likesRes.json()) as Array<{
        id?: number;
        title?: string;
        permalink_url?: string;
        artwork_url?: string;
        user?: { username?: string };
      }>;
      if (Array.isArray(trArr)) {
        for (const tr of trArr) {
          if (!tr.permalink_url || !tr.title) continue;
          out.push({
            id: `sc-tr-${tr.id || tr.title}`,
            provider: 'soundcloud',
            kind: 'track',
            title: tr.title,
            subtitle: tr.user?.username || 'SoundCloud Track',
            sourceUrl: tr.permalink_url,
            embedUrl: `https://w.soundcloud.com/player/?url=${encodeURIComponent(tr.permalink_url)}&color=%23f59e0b&auto_play=true&visual=true`,
            thumbnail: tr.artwork_url || undefined,
          });
        }
      }
    }

    return out;
  }

  // Mixcloud library
  const out: MusicAccountEntryOut[] = [];
  const tokQ = `access_token=${encodeURIComponent(token)}&limit=20`;
  const [castsRes, favsRes] = await Promise.all([
    fetch(`https://api.mixcloud.com/me/cloudcasts/?${tokQ}`, {
      signal: AbortSignal.timeout(10000),
    }),
    fetch(`https://api.mixcloud.com/me/favorites/?${tokQ}`, {
      signal: AbortSignal.timeout(10000),
    }),
  ]);

  if (castsRes.status === 401) {
    throw new Error('Mixcloud session expired. Please sign in again.');
  }

  const pushCloudcasts = async (res: globalThis.Response, label: string) => {
    if (!res.ok) return;
    const json = (await res.json()) as {
      data?: Array<{
        key?: string;
        name?: string;
        url?: string;
        user?: { name?: string; username?: string };
        pictures?: { medium?: string; thumbnail?: string };
      }>;
    };
    for (const item of json.data || []) {
      if (!item.key || !item.name) continue;
      if (out.some((x) => x.sourceUrl === item.url)) continue;
      out.push({
        id: `mc-${item.key}`,
        provider: 'mixcloud',
        kind: 'mix',
        title: item.name,
        subtitle: `${item.user?.name || item.user?.username || label} · Mixcloud`,
        sourceUrl: item.url || `https://www.mixcloud.com${item.key}`,
        embedUrl: `https://www.mixcloud.com/widget/iframe/?hide_cover=1&feed=${encodeURIComponent(item.key)}`,
        thumbnail: item.pictures?.medium || item.pictures?.thumbnail,
      });
    }
  };

  await Promise.all([
    pushCloudcasts(castsRes, 'Your Upload'),
    pushCloudcasts(favsRes, 'Favorite Mix'),
  ]);

  return out;
}

export function getCookieOptions(maxAgeMs: number, path = '/') {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path,
    maxAge: maxAgeMs,
  };
}

export function readCookie(req: Request, name: string): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const val = cookies?.[name];
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}
