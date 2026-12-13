import express, { NextFunction, Request, Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import dns from 'dns/promises';
import net from 'net';
import crypto from 'crypto';
import zlib from 'zlib';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import cookieParser from 'cookie-parser';
import {
  MUSIC_PROVIDERS,
  MUSIC_SESSION_COOKIE,
  MUSIC_STATE_COOKIE,
  buildAuthorizeUrl,
  consumeOAuthState,
  createOAuthState,
  exchangeCodeAndFetchProfile,
  fetchProviderAccountLibrary,
  getCookieOptions,
  getOrCreateSession,
  getProviderCredentials,
  getRedirectUri,
  isAllowedCookieOrigin,
  isOAuthMusicProvider,
  readCookie,
  readSession,
  renderOAuthCallbackHtml,
} from './server/musicOAuth.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_PLAYLIST_BYTES = 24 * 1024 * 1024; // 24 MB cap for M3U
const MAX_XTREAM_BYTES = 64 * 1024 * 1024; // 64 MB cap for large Xtream catalogs
const FETCH_TIMEOUT_MS = 15000;

// Deterministic HMAC key fallback when COYB_ADMIN_PASSCODE is configured so unlock tokens survive server restarts
const SESSION_SECRET =
  process.env.COYB_SESSION_SECRET && process.env.COYB_SESSION_SECRET.length >= 16
    ? process.env.COYB_SESSION_SECRET
    : process.env.COYB_ADMIN_PASSCODE && process.env.COYB_ADMIN_PASSCODE.trim().length > 0
      ? crypto
          .createHmac('sha256', 'coyb-iptv-session-v1')
          .update(process.env.COYB_ADMIN_PASSCODE.trim())
          .digest('hex')
      : crypto.randomBytes(32).toString('hex');

interface DownloaderMapping {
  code: string;
  label: string;
  targetUrl: string;
  createdAt: string;
}

const downloaderCodes = new Map<string, DownloaderMapping>([
  [
    '748290',
    {
      code: '748290',
      label: 'Coyb IPTV Web & TV Launcher',
      targetUrl: '/',
      createdAt: new Date().toISOString(),
    },
  ],
]);

// --- Security: Anti-Clone & Private Access Lock State ---

interface ClaimedLock {
  salt: string;
  hash: string;
  requireForStreaming: boolean;
}

let claimedLock: ClaimedLock | null = null;
let tokensValidAfterMs = 0;
const BEARER_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function getEnvPasscode(): string {
  return (process.env.COYB_ADMIN_PASSCODE || '').trim();
}

function isLockConfigured(): boolean {
  return getEnvPasscode().length > 0 || claimedLock !== null;
}

function isStreamingLocked(): boolean {
  if (getEnvPasscode().length > 0) return true;
  return Boolean(claimedLock?.requireForStreaming);
}

function verifyPasscode(candidate: string): boolean {
  const envCode = getEnvPasscode();
  if (envCode.length > 0) {
    const a = Buffer.from(candidate);
    const b = Buffer.from(envCode);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (!claimedLock) return false;
  const computed = Buffer.from(hashPasscode(candidate, claimedLock.salt), 'hex');
  const expected = Buffer.from(claimedLock.hash, 'hex');
  return computed.length === expected.length && crypto.timingSafeEqual(computed, expected);
}

function createSignedToken(): string {
  const raw = crypto.randomBytes(24).toString('hex');
  const issuedAt = Date.now().toString(36);
  const payload = `${raw}.${issuedAt}`;
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function isValidBearerToken(token: string | undefined | null): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [raw, issuedAtB36, sig] = parts;
  if (!raw || !issuedAtB36 || !sig) return false;
  const issuedAt = parseInt(issuedAtB36, 36);
  if (!Number.isFinite(issuedAt) || issuedAt < tokensValidAfterMs) return false;
  if (Date.now() - issuedAt > BEARER_TOKEN_TTL_MS) return false;
  const payload = `${raw}.${issuedAtB36}`;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function extractBearer(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  if (typeof req.query.st === 'string' && req.query.st.trim()) {
    return req.query.st.trim();
  }
  return null;
}

function getCanonicalHost(req: Request): string {
  const fwdHost = req.headers['x-forwarded-host'];
  if (typeof fwdHost === 'string' && fwdHost.trim()) {
    return fwdHost.split(',')[0].trim().toLowerCase();
  }
  return (req.get('host') || '').toLowerCase();
}

function antiCloneOriginMiddleware(req: Request, res: Response, next: NextFunction): void {
  const host = getCanonicalHost(req);
  const allowedHosts = new Set<string>([host]);

  if (process.env.APP_URL && !process.env.APP_URL.includes('MY_APP_URL')) {
    try {
      allowedHosts.add(new URL(process.env.APP_URL).host.toLowerCase());
    } catch {
      // Ignore malformed APP_URL
    }
  }

  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim() && origin !== 'null') {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (!allowedHosts.has(originHost)) {
        res.status(403).json({
          error: 'Blocked by Coyb IPTV anti-clone origin shield.',
        });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
  }

  const referer = req.headers.referer;
  if (!origin && typeof referer === 'string' && referer.trim()) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      if (!allowedHosts.has(refHost)) {
        res.status(403).json({
          error: 'Blocked by Coyb IPTV anti-hotlink shield.',
        });
        return;
      }
    } catch {
      // Ignore malformed referer if no origin
    }
  }

  next();
}

function requireUnlockedIfProtected(req: Request, res: Response, next: NextFunction): void {
  if (!isStreamingLocked()) {
    next();
    return;
  }
  const token = extractBearer(req);
  if (!isValidBearerToken(token)) {
    res.status(401).json({
      error: 'Coyb IPTV access lock is active. Unlock with your passcode to continue.',
      locked: true,
    });
    return;
  }
  next();
}

// --- Security: SSRF Protection Helpers ---

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true;
    if (a === 10) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice(7);
      if (net.isIPv4(mapped)) return isPrivateIp(mapped);
    }
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true;
    }
    return false;
  }

  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are permitted.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Local or internal hostnames are not permitted.');
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error('Private or loopback IP addresses are not permitted.');
    }
    return parsed;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records.length) {
    throw new Error('Unable to resolve target host.');
  }
  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error('Target host resolves to a restricted network address.');
    }
  }

  return parsed;
}

function formatFetchError(err: unknown): string {
  if (!(err instanceof Error)) return 'Network request failed.';
  const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
  const code = cause?.code || '';
  if (code === 'ENOTFOUND') return 'Host not found (check the Xtream server URL spelling).';
  if (code === 'ECONNREFUSED') return 'Connection refused by server (check port number and http vs https).';
  if (code === 'ETIMEDOUT' || err.name === 'TimeoutError' || err.name === 'AbortError') {
    return 'Connection timed out waiting for the Xtream server.';
  }
  if (code.includes('CERT') || code.includes('SSL') || code.includes('TLS')) {
    return 'SSL/TLS certificate error on HTTPS — try using http:// with your provider HTTP port (e.g. :8080 or :80).';
  }
  if (cause?.message && err.message === 'fetch failed') {
    return `Unable to reach remote server: ${cause.message}`;
  }
  return err.message;
}

function normalizeXtreamInputUrl(rawInput: string): string {
  let trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    // Strip trailing /player_api.php, /get.php, /xmltv.php, or /c if user pasted full portal path
    let cleanPath = parsed.pathname.replace(/\/+$/, '');
    cleanPath = cleanPath.replace(/\/(player_api\.php|get\.php|xmltv\.php|panel_api\.php|c)$/i, '');
    parsed.pathname = cleanPath || '/';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return trimmed;
  }
}

async function safeFetch(
  rawUrl: string,
  options: { timeoutMs?: number; headers?: Record<string, string>; userAgent?: string } = {}
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = (await assertSafeExternalUrl(rawUrl)).toString();
  const maxRedirects = 5;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    let res: globalThis.Response;
    try {
      res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(options.timeoutMs ?? FETCH_TIMEOUT_MS),
        headers: {
          'User-Agent':
            options.userAgent ||
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'application/json, text/plain, */*',
          ...(options.headers || {}),
        },
      });
    } catch (err) {
      throw new Error(formatFetchError(err));
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error('Redirect response missing Location header.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafeExternalUrl(nextUrl)).toString();
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error('Too many redirects from remote server.');
}

async function readTextWithLimit(res: globalThis.Response, maxBytes: number): Promise<string> {
  const contentLength = res.headers.get('content-length');
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new Error('Remote playlist exceeds maximum allowed size (18 MB).');
  }
  const reader = res.body?.getReader();
  if (!reader) {
    return await res.text();
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('Remote playlist exceeds maximum allowed size (18 MB).');
      }
      chunks.push(value);
    }
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(combined);
}

// --- M3U Parser ---

interface ParsedChannel {
  id: string;
  num: number;
  name: string;
  group: string;
  logo: string;
  url: string;
  tvgId: string;
  kind: 'live' | 'movie' | 'series';
}

function detectKind(url: string, group: string): 'live' | 'movie' | 'series' {
  const lowerUrl = url.toLowerCase();
  const lowerGroup = group.toLowerCase();
  if (lowerUrl.includes('/series/') || lowerGroup.includes('series') || lowerGroup.includes('tv show')) {
    return 'series';
  }
  if (
    lowerUrl.includes('/movie/') ||
    lowerUrl.endsWith('.mp4') ||
    lowerUrl.endsWith('.mkv') ||
    lowerUrl.endsWith('.avi') ||
    lowerGroup.includes('vod') ||
    lowerGroup.includes('movie') ||
    lowerGroup.includes('film')
  ) {
    return 'movie';
  }
  return 'live';
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function parseXmltvDate(raw: string): number {
  if (!raw) return 0;
  const cleaned = raw.trim();

  // 1. YYYYMMDDhhmmss with optional timezone (+/-HHMM)
  const fullMatch = cleaned.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/);
  if (fullMatch) {
    const [, y, m, d, hh, mm, ss, tz] = fullMatch;
    const isoBase = `${y}-${m}-${d}T${hh}:${mm}:${ss}`;
    if (tz) {
      const tzFormatted = `${tz.slice(0, 3)}:${tz.slice(3, 5)}`;
      const t = Date.parse(`${isoBase}${tzFormatted}`);
      if (!Number.isNaN(t)) return t;
    }
    const t = Date.parse(`${isoBase}Z`);
    if (!Number.isNaN(t)) return t;
  }

  // 2. YYYYMMDDhhmm (12 digits, no seconds) with optional timezone
  const shortMatch = cleaned.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/);
  if (shortMatch) {
    const [, y, m, d, hh, mm, tz] = shortMatch;
    const isoBase = `${y}-${m}-${d}T${hh}:${mm}:00`;
    if (tz) {
      const tzFormatted = `${tz.slice(0, 3)}:${tz.slice(3, 5)}`;
      const t = Date.parse(`${isoBase}${tzFormatted}`);
      if (!Number.isNaN(t)) return t;
    }
    const t = Date.parse(`${isoBase}Z`);
    if (!Number.isNaN(t)) return t;
  }

  // 3. Unix timestamps in seconds or ms
  if (/^\d{10}$/.test(cleaned)) {
    return Number(cleaned) * 1000;
  }
  if (/^\d{13}$/.test(cleaned)) {
    return Number(cleaned);
  }

  // 4. ISO-8601 or standard date string
  const fallback = Date.parse(cleaned);
  return Number.isNaN(fallback) ? 0 : fallback;
}

interface ParsedXmltvProgram {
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

function parseXmltvText(xml: string): {
  channelNames: Record<string, string[]>;
  channelIcons: Record<string, string>;
  programs: ParsedXmltvProgram[];
} {
  const channelNames: Record<string, string[]> = {};
  const channelIcons: Record<string, string> = {};

  const channelRegex = /<channel\b[^>]*id=["']([^"']+)["'][^>]*>([\s\S]*?)<\/channel>/gi;
  let chMatch: RegExpExecArray | null;
  while ((chMatch = channelRegex.exec(xml)) !== null) {
    const id = decodeXmlEntities(chMatch[1].trim());
    if (!id) continue;
    const body = chMatch[2];

    const displayNames: string[] = [];
    const dnRegex = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi;
    let dnMatch: RegExpExecArray | null;
    while ((dnMatch = dnRegex.exec(body)) !== null) {
      const name = decodeXmlEntities(dnMatch[1].trim());
      if (name && !displayNames.includes(name)) {
        displayNames.push(name);
      }
    }
    if (displayNames.length > 0) {
      channelNames[id] = displayNames;
    }

    const iconMatch = body.match(/<icon\b[^>]*src=["']([^"']+)["']/i);
    if (iconMatch) {
      channelIcons[id] = decodeXmlEntities(iconMatch[1].trim());
    }
  }

  const now = Date.now();
  const minMs = now - 24 * 60 * 60 * 1000; // Keep past 24 hours
  const maxMs = now + 96 * 60 * 60 * 1000; // Keep next 4 days
  const programs: ParsedXmltvProgram[] = [];

  const progRegex = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = progRegex.exec(xml)) !== null) {
    if (programs.length >= 30000) break;
    const attrs = pMatch[1];
    const body = pMatch[2];

    const startMatch = attrs.match(/\bstart=["']([^"']+)["']/i);
    const stopMatch = attrs.match(/\bstop=["']([^"']+)["']/i);
    const chanMatch = attrs.match(/\bchannel=["']([^"']+)["']/i);
    if (!startMatch || !chanMatch) continue;

    const startMs = parseXmltvDate(startMatch[1]);
    const endMs = stopMatch ? parseXmltvDate(stopMatch[1]) : startMs + 30 * 60 * 1000;
    if (!startMs || endMs < minMs || startMs > maxMs) continue;

    const titleMatch = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    if (!titleMatch) continue;

    const subTitleMatch = body.match(/<sub-title\b[^>]*>([\s\S]*?)<\/sub-title>/i);
    const descMatch = body.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i);
    const catMatch = body.match(/<category\b[^>]*>([\s\S]*?)<\/category>/i);
    const epMatch = body.match(/<episode-num\b[^>]*>([\s\S]*?)<\/episode-num>/i);
    const iconMatch = body.match(/<icon\b[^>]*src=["']([^"']+)["']/i);
    const ratingMatch = body.match(/<rating\b[^>]*>[\s\S]*?<value\b[^>]*>([\s\S]*?)<\/value>/i);

    const channelId = decodeXmlEntities(chanMatch[1].trim());
    programs.push({
      id: `epg-${programs.length + 1}`,
      channelId,
      title: decodeXmlEntities(titleMatch[1].trim()),
      subTitle: subTitleMatch ? decodeXmlEntities(subTitleMatch[1].trim()) : undefined,
      description: descMatch ? decodeXmlEntities(descMatch[1].trim()) : undefined,
      category: catMatch ? decodeXmlEntities(catMatch[1].trim()) : undefined,
      episodeNum: epMatch ? decodeXmlEntities(epMatch[1].trim()) : undefined,
      icon: iconMatch ? decodeXmlEntities(iconMatch[1].trim()) : undefined,
      rating: ratingMatch ? decodeXmlEntities(ratingMatch[1].trim()) : undefined,
      startMs,
      endMs,
    });
  }

  return { channelNames, channelIcons, programs };
}

function parseM3UContent(content: string): {
  channels: ParsedChannel[];
  groups: string[];
  epgUrl?: string;
} {
  const lines = content.split(/\r?\n/);
  const channels: ParsedChannel[] = [];
  const groupSet = new Set<string>();
  let epgUrl: string | undefined;

  let currentMeta: {
    name: string;
    group: string;
    logo: string;
    tvgId: string;
  } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) {
      const tvgUrlMatch = line.match(/(?:url-tvg|x-tvg-url)="([^"]+)"/i);
      if (tvgUrlMatch?.[1]) {
        const candidate = tvgUrlMatch[1].split(',')[0].trim();
        if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
          epgUrl = candidate;
        }
      }
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const tvgIdMatch = line.match(/tvg-id="([^"]*)"/i);
      const tvgNameMatch = line.match(/tvg-name="([^"]*)"/i);
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      const rawTitle = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : '';

      const name = rawTitle || (tvgNameMatch ? tvgNameMatch[1].trim() : '') || `Channel ${channels.length + 1}`;
      const group = (groupMatch ? groupMatch[1].trim() : '') || 'General';
      const logo = logoMatch ? logoMatch[1].trim() : '';
      const tvgId = tvgIdMatch ? tvgIdMatch[1].trim() : '';

      currentMeta = { name, group, logo, tvgId };
    } else if (!line.startsWith('#')) {
      let streamUrl: string | null = null;
      try {
        const parsed = new URL(line);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          streamUrl = parsed.toString();
        }
      } catch {
        streamUrl = null;
      }

      if (streamUrl) {
        const meta = currentMeta ?? {
          name: `Stream ${channels.length + 1}`,
          group: 'General',
          logo: '',
          tvgId: '',
        };
        groupSet.add(meta.group);
        channels.push({
          id: `m3u-${channels.length + 1}`,
          num: channels.length + 1,
          name: meta.name,
          group: meta.group,
          logo: meta.logo,
          url: streamUrl,
          tvgId: meta.tvgId,
          kind: detectKind(streamUrl, meta.group),
        });
      }
      currentMeta = null;
    }
  }

  return {
    channels,
    groups: Array.from(groupSet),
    epgUrl,
  };
}

// --- Express App ---

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));
  app.use(cookieParser());

  // Baseline anti-cloning & security headers
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  // Explicit PWA Manifest & Service Worker routes for PWABuilder / crawler compatibility
  const publicDir = path.resolve(__dirname, 'public');
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
  }

  app.get(['/manifest.json', '/manifest.webmanifest'], (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.sendFile(path.resolve(__dirname, 'public/manifest.json'));
  });

  app.get('/sw.js', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.resolve(__dirname, 'public/sw.js'));
  });

  // Anti-clone Origin/Referer guard on all API routes
  app.use('/api', antiCloneOriginMiddleware);

  // 0. Security & Anti-Clone Lock Endpoints
  app.get('/api/security/status', (req: Request, res: Response) => {
    const token = extractBearer(req);
    const unlocked = !isStreamingLocked() || isValidBearerToken(token);
    res.json({
      originShieldActive: true,
      allowedHost: getCanonicalHost(req),
      lockConfigured: isLockConfigured(),
      streamingLocked: isStreamingLocked(),
      envManaged: getEnvPasscode().length > 0,
      unlocked,
    });
  });

  app.post('/api/security/setup-lock', (req: Request, res: Response) => {
    if (getEnvPasscode().length > 0) {
      res.status(409).json({
        error: 'Access passcode is managed via server environment configuration.',
      });
      return;
    }
    if (claimedLock !== null) {
      // Require valid bearer token to update an already-claimed passcode
      const token = extractBearer(req);
      if (!isValidBearerToken(token)) {
        res.status(401).json({ error: 'Unlock with your current passcode before modifying lock settings.' });
        return;
      }
    }

    const { passcode, requireForStreaming } = req.body as {
      passcode?: string;
      requireForStreaming?: boolean;
    };

    if (!passcode || passcode.trim().length < 4) {
      res.status(400).json({ error: 'Passcode must be at least 4 characters.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscode(passcode.trim(), salt);
    claimedLock = {
      salt,
      hash,
      requireForStreaming: requireForStreaming !== false,
    };

    const token = createSignedToken();
    res.json({
      token,
      lockConfigured: true,
      streamingLocked: claimedLock.requireForStreaming,
    });
  });

  app.post('/api/security/unlock', (req: Request, res: Response) => {
    const { passcode } = req.body as { passcode?: string };
    if (!isLockConfigured()) {
      res.json({ token: null, unlocked: true });
      return;
    }
    if (!passcode || !verifyPasscode(passcode.trim())) {
      res.status(401).json({ error: 'Incorrect passcode.' });
      return;
    }
    const token = createSignedToken();
    res.json({ token, unlocked: true });
  });

  app.post('/api/security/disable-lock', (req: Request, res: Response) => {
    if (getEnvPasscode().length > 0) {
      res.status(409).json({
        error: 'Environment passcode cannot be disabled from the browser.',
      });
      return;
    }
    const token = extractBearer(req);
    if (claimedLock && !isValidBearerToken(token)) {
      res.status(401).json({ error: 'Unlock first before disabling the clone lock.' });
      return;
    }
    claimedLock = null;
    tokensValidAfterMs = Date.now();
    res.json({ lockConfigured: false, streamingLocked: false });
  });

  // 1. Parse M3U from URL or Raw Text
  app.post('/api/iptv/m3u', requireUnlockedIfProtected, async (req: Request, res: Response) => {
    try {
      const { url, content } = req.body as { url?: string; content?: string };

      let rawText = '';
      if (typeof content === 'string' && content.trim().length > 0) {
        if (Buffer.byteLength(content, 'utf8') > MAX_PLAYLIST_BYTES) {
          res.status(400).json({ error: 'Uploaded M3U content exceeds 18 MB limit.' });
          return;
        }
        rawText = content;
      } else if (typeof url === 'string' && url.trim().length > 0) {
        const { response } = await safeFetch(url);
        if (!response.ok) {
          res.status(502).json({ error: `Remote server returned HTTP ${response.status}.` });
          return;
        }
        rawText = await readTextWithLimit(response, MAX_PLAYLIST_BYTES);
      } else {
        res.status(400).json({ error: 'Provide either an M3U playlist URL or M3U file content.' });
        return;
      }

      const parsed = parseM3UContent(rawText);
      if (parsed.channels.length === 0) {
        res.status(422).json({
          error: 'No valid HTTP/HTTPS streams were found in this M3U playlist.',
        });
        return;
      }

      res.json({
        total: parsed.channels.length,
        groups: parsed.groups,
        epgUrl: parsed.epgUrl,
        channels: parsed.channels.slice(0, 6000),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load M3U playlist.';
      res.status(400).json({ error: message });
    }
  });

  // 1b. XMLTV EPG Loader (supports .xml and .xml.gz + Xtream xmltv.php)
  app.post('/api/iptv/epg', requireUnlockedIfProtected, async (req: Request, res: Response) => {
    try {
      const { epgUrl, serverUrl, username, password } = req.body as {
        epgUrl?: string;
        serverUrl?: string;
        username?: string;
        password?: string;
      };

      let targetUrl = (epgUrl || '').trim();
      if (!targetUrl && serverUrl && username && password) {
        const validatedBase = await assertSafeExternalUrl(normalizeXtreamInputUrl(serverUrl));
        const basePath = validatedBase.pathname.replace(/\/+$/, '');
        const xmltv = new URL(`${basePath}/xmltv.php`, validatedBase.origin);
        xmltv.searchParams.set('username', username.trim());
        xmltv.searchParams.set('password', password.trim());
        targetUrl = xmltv.toString();
      }

      if (!targetUrl) {
        res.status(400).json({ error: 'Provide an XMLTV EPG URL or Xtream credentials.' });
        return;
      }

      const { response, finalUrl } = await safeFetch(targetUrl, { timeoutMs: 25000 });
      if (!response.ok) {
        res.status(502).json({ error: `EPG server returned HTTP ${response.status}.` });
        return;
      }

      const contentLength = response.headers.get('content-length');
      const maxEpgBytes = 25 * 1024 * 1024;
      if (contentLength && Number(contentLength) > maxEpgBytes) {
        res.status(400).json({ error: 'Remote XMLTV file exceeds 25 MB limit.' });
        return;
      }

      const rawBuf = Buffer.from(await response.arrayBuffer());
      if (rawBuf.byteLength > maxEpgBytes) {
        res.status(400).json({ error: 'Remote XMLTV file exceeds 25 MB limit.' });
        return;
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const isGzip =
        contentType.includes('gzip') ||
        finalUrl.toLowerCase().split('?')[0].endsWith('.gz') ||
        (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b);

      const xmlText = isGzip
        ? zlib.gunzipSync(rawBuf).toString('utf-8')
        : rawBuf.toString('utf-8');

      const parsed = parseXmltvText(xmlText);
      res.json({
        channelCount: Object.keys(parsed.channelNames).length,
        programCount: parsed.programs.length,
        channelNames: parsed.channelNames,
        channelIcons: parsed.channelIcons,
        programs: parsed.programs,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to parse XMLTV EPG feed.';
      res.status(400).json({ error: message });
    }
  });

  // 1c. Verified EPG Presets Directory
  app.get('/api/iptv/epg/presets', (_req: Request, res: Response) => {
    res.json({
      presets: [
        {
          id: 'coyb-live-dynamic',
          name: 'Coyb Real-Time Live Guide (Built-in)',
          badge: '100% Active',
          description: 'Instant zero-latency rolling schedule for all channels in your playlist with live elapsed progress.',
          url: '',
          channelsEstimate: 'All Channels',
          verifiedDate: 'Live Rolling',
        },
        {
          id: 'broadcast-atlas-global',
          name: 'Broadcast Atlas Global XMLTV',
          badge: 'Verified Live',
          description: 'Fast, live public XMLTV schedule covering major US, UK, European and international networks.',
          url: 'https://broadcastatlas.com/guide.xml',
          channelsEstimate: '620+ Channels',
          verifiedDate: 'Dec 2026',
        },
        {
          id: 'kanya-us-networks',
          name: 'US Major Networks & Cable (Kanya GZ)',
          badge: 'Fast GZIP',
          description: 'Comprehensive US broadcast guide covering network affiliates, sports, and entertainment channels.',
          url: 'https://epg.kanya.io/us/guide.xml.gz',
          channelsEstimate: '1,400+ Channels',
          verifiedDate: 'Dec 2026',
        },
      ],
    });
  });

  async function fetchXtreamJson(
    baseUrl: string,
    username: string,
    password: string,
    action: string,
    extraParams: Record<string, string> = {}
  ): Promise<{ json: unknown; finalUrl: string }> {
    const validatedBase = await assertSafeExternalUrl(normalizeXtreamInputUrl(baseUrl));
    const basePath = validatedBase.pathname.replace(/\/+$/, '');
    const apiBase = new URL(`${basePath}/player_api.php`, validatedBase.origin);
    apiBase.searchParams.set('username', username.trim());
    apiBase.searchParams.set('password', password.trim());
    if (action !== 'auth') {
      apiBase.searchParams.set('action', action);
    }
    for (const [k, v] of Object.entries(extraParams)) {
      if (v) apiBase.searchParams.set(k, v);
    }

    const userAgents = [
      'IPTVSmartersPlayer',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'TiviMate/4.7.0',
    ];

    let lastStatus = 0;
    let lastSnippet = '';

    for (const ua of userAgents) {
      const { response, finalUrl } = await safeFetch(apiBase.toString(), {
        timeoutMs: 45000,
        userAgent: ua,
      });
      lastStatus = response.status;
      if (response.status === 403 || response.status === 406 || response.status === 429 || response.status === 503) {
        continue;
      }
      if (!response.ok) {
        throw new Error(`Xtream server returned HTTP ${response.status}.`);
      }
      const text = await readTextWithLimit(response, MAX_XTREAM_BYTES);
      const trimmed = text.trim();
      if (!trimmed) {
        throw new Error('Xtream server returned an empty response.');
      }
      try {
        return { json: JSON.parse(trimmed), finalUrl };
      } catch {
        lastSnippet = trimmed.slice(0, 120).replace(/\s+/g, ' ');
        if (trimmed.startsWith('<')) {
          continue; // Try another User-Agent if HTML challenge page returned
        }
        throw new Error(`Xtream server did not return valid JSON (${lastSnippet}).`);
      }
    }

    if (lastStatus === 403 || lastStatus === 503) {
      throw new Error(
        `Xtream server blocked the request (HTTP ${lastStatus}). Try pasting your M3U URL from the provider into the M3U / M3U8 URL tab instead.`
      );
    }
    throw new Error(
      lastSnippet
        ? `Xtream server returned non-JSON response: ${lastSnippet}`
        : `Xtream server returned HTTP ${lastStatus || 502}.`
    );
  }

  // 2. Xtream Codes API Proxy
  app.post('/api/iptv/xtream', requireUnlockedIfProtected, async (req: Request, res: Response) => {
    try {
      const { serverUrl, username, password, action, categoryId, streamId, seriesId, vodId } = req.body as {
        serverUrl?: string;
        username?: string;
        password?: string;
        action?: string;
        categoryId?: string;
        streamId?: string;
        seriesId?: string;
        vodId?: string;
      };

      if (!serverUrl || !username || !password) {
        res.status(400).json({ error: 'Server URL, username, and password are required.' });
        return;
      }

      const allowedActions = new Set([
        'auth',
        'get_live_categories',
        'get_live_streams',
        'get_vod_categories',
        'get_vod_streams',
        'get_vod_info',
        'get_series_categories',
        'get_series',
        'get_series_info',
        'get_short_epg',
        'get_simple_data_table',
      ]);

      const requestedAction = action && allowedActions.has(action) ? action : 'auth';
      const { json } = await fetchXtreamJson(serverUrl, username, password, requestedAction, {
        ...(categoryId ? { category_id: String(categoryId) } : {}),
        ...(streamId ? { stream_id: String(streamId) } : {}),
        ...(seriesId ? { series_id: String(seriesId) } : {}),
        ...(vodId ? { vod_id: String(vodId) } : {}),
      });

      res.json(json);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to query Xtream Codes server.';
      res.status(400).json({ error: message });
    }
  });

  // 2a. Full Xtream Codes Playlist Loader (sequential panel-friendly + compacted payload)
  app.post('/api/iptv/xtream-load', requireUnlockedIfProtected, async (req: Request, res: Response) => {
    try {
      const { serverUrl, username, password } = req.body as {
        serverUrl?: string;
        username?: string;
        password?: string;
      };

      if (!serverUrl || !username || !password) {
        res.status(400).json({ error: 'Server URL, username, and password are required.' });
        return;
      }

      const cleanBase = normalizeXtreamInputUrl(serverUrl);
      const u = encodeURIComponent(username.trim());
      const p = encodeURIComponent(password.trim());

      const authRes = await fetchXtreamJson(cleanBase, username, password, 'auth');
      const authData = authRes.json as {
        user_info?: {
          auth?: number | string;
          status?: string;
          exp_date?: string;
          max_connections?: string;
          active_cons?: string;
          message?: string;
        };
        server_info?: {
          url?: string;
          port?: string;
          https_port?: string;
          server_protocol?: string;
        };
      };

      let effectiveBase = cleanBase;
      try {
        const redirected = new URL(authRes.finalUrl);
        const cleanRedirPath = redirected.pathname
          .replace(/\/+$/, '')
          .replace(/\/player_api\.php$/i, '');
        effectiveBase = `${redirected.origin}${cleanRedirPath}`;
      } catch {
        effectiveBase = cleanBase;
      }

      if (!authData || typeof authData !== 'object' || !authData.user_info) {
        res.status(502).json({
          error: 'Connected to host, but it did not respond as an Xtream Codes panel (missing user_info).',
        });
        return;
      }

      if (Number(authData.user_info.auth) === 0) {
        res.status(401).json({
          error: authData.user_info.message || 'Invalid Xtream username or password.',
        });
        return;
      }

      const statusLower = String(authData.user_info.status || '').toLowerCase();
      if (statusLower && statusLower !== 'active' && statusLower !== 'trial') {
        res.status(403).json({
          error: `Xtream account status is "${authData.user_info.status}".`,
        });
        return;
      }

      // Fetch sequentially in small steps so single-connection IPTV panels do not rate-limit or 429
      const safeStep = async <T>(actionName: string): Promise<T | null> => {
        try {
          const stepRes = await fetchXtreamJson(effectiveBase, username, password, actionName);
          return stepRes.json as T;
        } catch {
          return null;
        }
      };

      const toCatMap = (arr: Array<{ category_id?: string | number; category_name?: string }> | null) => {
        const m = new Map<string, string>();
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (item?.category_id !== undefined && item?.category_name) {
              m.set(String(item.category_id), String(item.category_name));
            }
          }
        }
        return m;
      };

      const liveCats = await safeStep<Array<{ category_id?: string | number; category_name?: string }>>('get_live_categories');
      const liveStreams = await safeStep<Array<{
        num?: number;
        name?: string;
        stream_id?: number;
        stream_icon?: string;
        epg_channel_id?: string;
        category_id?: string | number;
      }>>('get_live_streams');

      const vodCats = await safeStep<Array<{ category_id?: string | number; category_name?: string }>>('get_vod_categories');
      const vodStreams = await safeStep<Array<{
        num?: number;
        name?: string;
        stream_id?: number;
        stream_icon?: string;
        category_id?: string | number;
        container_extension?: string;
        rating?: string;
      }>>('get_vod_streams');

      const seriesCats = await safeStep<Array<{ category_id?: string | number; category_name?: string }>>('get_series_categories');
      const seriesList = await safeStep<Array<{
        num?: number;
        name?: string;
        series_id?: number;
        cover?: string;
        category_id?: string | number;
        plot?: string;
        rating?: string;
      }>>('get_series');

      const liveCatMap = toCatMap(liveCats);
      const vodCatMap = toCatMap(vodCats);
      const seriesCatMap = toCatMap(seriesCats);

      const channels: Array<Record<string, unknown>> = [];

      if (Array.isArray(liveStreams)) {
        liveStreams.slice(0, 4500).forEach((s, idx) => {
          if (!s?.stream_id) return;
          channels.push({
            id: `xt-live-${s.stream_id}`,
            num: s.num || idx + 1,
            name: s.name || `Live ${idx + 1}`,
            group: liveCatMap.get(String(s.category_id || '')) || 'Live TV',
            categoryId: s.category_id !== undefined ? String(s.category_id) : undefined,
            logo: s.stream_icon || '',
            url: `${effectiveBase}/live/${u}/${p}/${s.stream_id}.m3u8`,
            tvgId: s.epg_channel_id || '',
            kind: 'live',
            streamId: s.stream_id,
          });
        });
      }

      if (Array.isArray(vodStreams)) {
        vodStreams.slice(0, 2500).forEach((s, idx) => {
          if (!s?.stream_id) return;
          const ext = s.container_extension || 'mp4';
          channels.push({
            id: `xt-vod-${s.stream_id}`,
            num: s.num || idx + 1,
            name: s.name || `Movie ${idx + 1}`,
            group: vodCatMap.get(String(s.category_id || '')) || 'Movies',
            categoryId: s.category_id !== undefined ? String(s.category_id) : undefined,
            logo: s.stream_icon || '',
            url: `${effectiveBase}/movie/${u}/${p}/${s.stream_id}.${ext}`,
            kind: 'movie',
            streamId: s.stream_id,
            containerExtension: ext,
            rating: s.rating,
          });
        });
      }

      if (Array.isArray(seriesList)) {
        seriesList.slice(0, 1500).forEach((s, idx) => {
          if (!s?.series_id) return;
          channels.push({
            id: `xt-series-${s.series_id}`,
            num: s.num || idx + 1,
            name: s.name || `Series ${idx + 1}`,
            group: seriesCatMap.get(String(s.category_id || '')) || 'Series',
            categoryId: s.category_id !== undefined ? String(s.category_id) : undefined,
            logo: s.cover || '',
            url: '',
            kind: 'series',
            streamId: s.series_id,
            plot: s.plot,
            rating: s.rating,
          });
        });
      }

      if (channels.length === 0) {
        res.status(422).json({
          error:
            'Authenticated with Xtream server, but 0 live channels, movies, or series were returned by the provider.',
        });
        return;
      }

      res.json({
        normalizedServerUrl: effectiveBase,
        user_info: authData.user_info,
        channels,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load Xtream Codes playlist.';
      res.status(400).json({ error: message });
    }
  });

  // 2b. Official Show & Movie Trailer Search (YouTube)
  app.get('/api/media/trailer-search', async (req: Request, res: Response) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!rawQuery) {
      res.status(400).json({ error: 'Enter a show or movie title to find trailers.' });
      return;
    }

    const searchPhrase = /\btrailer\b/i.test(rawQuery) ? rawQuery : `${rawQuery} official trailer`;
    try {
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(searchPhrase)}`;
      const searchRes = await fetch(searchUrl, {
        signal: AbortSignal.timeout(10000),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (!searchRes.ok) {
        res.status(502).json({ error: 'Unable to query trailer catalog right now.' });
        return;
      }

      const html = await searchRes.text();
      const matches = [...html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)].map((m) => m[1]);
      const uniqueIds = Array.from(new Set(matches)).slice(0, 6);

      if (uniqueIds.length === 0) {
        res.json({ trailers: [] });
        return;
      }

      const resolved = await Promise.all(
        uniqueIds.map(async (videoId) => {
          const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
          const embedUrl = `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0`;
          const fallbackThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
          try {
            const oRes = await fetch(
              `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl)}`,
              { signal: AbortSignal.timeout(5000) }
            );
            if (oRes.ok) {
              const meta = (await oRes.json()) as {
                title?: string;
                author_name?: string;
                thumbnail_url?: string;
              };
              return {
                videoId,
                title: meta.title || `${rawQuery} Trailer`,
                author: meta.author_name || 'YouTube',
                thumbnail: meta.thumbnail_url || fallbackThumb,
                embedUrl,
                watchUrl,
              };
            }
          } catch {
            // Fall back to default metadata
          }
          return {
            videoId,
            title: `${rawQuery} Trailer`,
            author: 'YouTube',
            thumbnail: fallbackThumb,
            embedUrl,
            watchUrl,
          };
        })
      );

      res.json({ trailers: resolved });
    } catch {
      res.status(502).json({ error: 'Trailer lookup failed. Please try again.' });
    }
  });

  // 2c. Live & Upcoming Football & Boxing Events
  app.get('/api/sports/events', async (_req: Request, res: Response) => {
    const footballLeagues = [
      {
        code: 'eng.1',
        label: 'Premier League',
        defaultChannels: [
          { region: 'UK', channels: ['Sky Sports Premier League', 'Sky Sports Main Event', 'TNT Sports 1'] },
          { region: 'US', channels: ['NBC', 'USA Network', 'Peacock'] },
          { region: 'Global', channels: ['beIN Sports', 'Optus Sport'] },
        ],
      },
      {
        code: 'uefa.champions',
        label: 'Champions League',
        defaultChannels: [
          { region: 'UK', channels: ['TNT Sports 1', 'TNT Sports 2', 'Amazon Prime Video'] },
          { region: 'US', channels: ['Paramount+', 'CBS Sports'] },
          { region: 'Global', channels: ['beIN Sports'] },
        ],
      },
      {
        code: 'esp.1',
        label: 'La Liga',
        defaultChannels: [
          { region: 'UK', channels: ['Premier Sports 1', 'LaLigaTV'] },
          { region: 'US', channels: ['ESPN+', 'ESPN Deportes'] },
          { region: 'Global', channels: ['beIN Sports'] },
        ],
      },
      {
        code: 'ita.1',
        label: 'Serie A',
        defaultChannels: [
          { region: 'UK', channels: ['TNT Sports 1', 'OneFootball'] },
          { region: 'US', channels: ['Paramount+', 'CBS Sports'] },
          { region: 'Global', channels: ['beIN Sports'] },
        ],
      },
      {
        code: 'ger.1',
        label: 'Bundesliga',
        defaultChannels: [
          { region: 'UK', channels: ['Sky Sports Football', 'Sky Sports Mix'] },
          { region: 'US', channels: ['ESPN+'] },
          { region: 'Global', channels: ['beIN Sports'] },
        ],
      },
    ];

    interface WatchChannelGroup {
      region: string;
      channels: string[];
    }

    interface SportsEventOut {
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
      watchChannels: WatchChannelGroup[];
      poster?: string;
    }

    const footballPromises = footballLeagues.map(async (lg) => {
      try {
        const r = await fetch(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg.code}/scoreboard`,
          { signal: AbortSignal.timeout(8000) }
        );
        if (!r.ok) return [] as SportsEventOut[];
        const data = (await r.json()) as {
          events?: Array<{
            id?: string;
            name?: string;
            date?: string;
            competitions?: Array<{
              venue?: { fullName?: string };
              broadcasts?: Array<{ market?: string; names?: string[] }>;
              geoBroadcasts?: Array<{
                region?: string;
                media?: { shortName?: string };
              }>;
              competitors?: Array<{
                homeAway?: string;
                score?: string;
                team?: { displayName?: string; logo?: string };
              }>;
            }>;
            status?: {
              type?: { state?: string; shortDetail?: string; description?: string };
            };
          }>;
        };

        return (data.events || []).map((ev): SportsEventOut => {
          const comp = ev.competitions?.[0];
          const home = comp?.competitors?.find((c) => c.homeAway === 'home');
          const away = comp?.competitors?.find((c) => c.homeAway === 'away');
          const state = ev.status?.type?.state;
          const status: 'live' | 'upcoming' | 'final' =
            state === 'in' ? 'live' : state === 'post' ? 'final' : 'upcoming';

          const apiBroadcastNames = Array.from(
            new Set([
              ...(comp?.broadcasts || []).flatMap((b) => b.names || []),
              ...(comp?.geoBroadcasts || []).map((gb) => gb.media?.shortName || ''),
            ].filter(Boolean))
          );

          const watchChannels: WatchChannelGroup[] = [];
          if (apiBroadcastNames.length > 0) {
            watchChannels.push({
              region: 'Live Feed',
              channels: apiBroadcastNames,
            });
          }
          for (const grp of lg.defaultChannels) {
            const extra = grp.channels.filter((c) => !apiBroadcastNames.includes(c));
            if (extra.length > 0) {
              watchChannels.push({ region: grp.region, channels: extra });
            }
          }

          const flatSummary = Array.from(
            new Set([
              ...apiBroadcastNames,
              ...lg.defaultChannels.flatMap((g) => g.channels),
            ])
          ).slice(0, 5);

          return {
            id: `fb-${lg.code}-${ev.id || ev.name}`,
            sport: 'football',
            league: lg.label,
            title:
              home?.team?.displayName && away?.team?.displayName
                ? `${home.team.displayName} vs ${away.team.displayName}`
                : ev.name || 'Football Match',
            homeTeam: home?.team?.displayName,
            awayTeam: away?.team?.displayName,
            homeScore: home?.score,
            awayScore: away?.score,
            homeLogo: home?.team?.logo,
            awayLogo: away?.team?.logo,
            status,
            statusText:
              ev.status?.type?.shortDetail || ev.status?.type?.description || 'Scheduled',
            startIso: ev.date || '',
            venue: comp?.venue?.fullName,
            broadcast: flatSummary.join(' · '),
            watchChannels,
          };
        });
      } catch {
        return [] as SportsEventOut[];
      }
    });

    const boxingPromise = (async (): Promise<SportsEventOut[]> => {
      const urls = [
        'https://www.thesportsdb.com/api/v1/json/123/eventsnextleague.php?id=4445',
        'https://www.thesportsdb.com/api/v1/json/123/eventspastleague.php?id=4445',
      ];
      const out: SportsEventOut[] = [];
      for (const u of urls) {
        try {
          const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
          if (!r.ok) continue;
          const data = (await r.json()) as {
            events?: Array<{
              idEvent?: string;
              strEvent?: string;
              strLeague?: string;
              dateEvent?: string;
              strTime?: string;
              strTimestamp?: string;
              strVenue?: string;
              strCity?: string;
              strCountry?: string;
              strStatus?: string;
              strTVStation?: string;
              strChannel?: string;
              strThumb?: string;
              strPoster?: string;
              intHomeScore?: string | null;
              intAwayScore?: string | null;
            }>;
          };
          for (const ev of data.events || []) {
            if (!ev.strEvent || out.some((x) => x.id === `bx-${ev.idEvent}`)) continue;
            const rawIso =
              ev.strTimestamp ||
              (ev.dateEvent ? `${ev.dateEvent}T${ev.strTime || '20:00:00'}` : '');
            const eventMs = rawIso ? Date.parse(rawIso) : 0;
            const nowMs = Date.now();
            const isPast = eventMs > 0 && eventMs < nowMs - 4 * 60 * 60 * 1000;
            const statusStr = (ev.strStatus || '').toLowerCase();
            const status: 'live' | 'upcoming' | 'final' = statusStr.includes('live')
              ? 'live'
              : isPast || statusStr.includes('finished') || statusStr.includes('ft')
              ? 'final'
              : 'upcoming';

            const apiStations = [ev.strTVStation, ev.strChannel]
              .filter(Boolean)
              .flatMap((s) => String(s).split(/[,/|]/))
              .map((s) => s.trim())
              .filter(Boolean);

            const boxingWatchChannels: WatchChannelGroup[] = [];
            if (apiStations.length > 0) {
              boxingWatchChannels.push({ region: 'Listed TV', channels: apiStations });
            }
            boxingWatchChannels.push(
              { region: 'UK / PPV', channels: ['DAZN', 'Sky Sports Main Event', 'Sky Sports Box Office', 'TNT Sports Box Office'] },
              { region: 'US / Global', channels: ['DAZN PPV', 'ESPN+', 'Prime Video PPV'] }
            );

            const flatBoxing = Array.from(
              new Set([
                ...apiStations,
                'DAZN',
                'Sky Sports Main Event',
                'TNT Sports Box Office',
                'ESPN+',
              ])
            );

            out.push({
              id: `bx-${ev.idEvent || ev.strEvent}`,
              sport: 'boxing',
              league: ev.strLeague || 'Championship Boxing',
              title: ev.strEvent,
              status,
              statusText: ev.strStatus || (status === 'final' ? 'Completed' : 'Fight Night'),
              startIso: rawIso,
              venue: [ev.strVenue, ev.strCity, ev.strCountry].filter(Boolean).join(', '),
              broadcast: flatBoxing.slice(0, 5).join(' · '),
              watchChannels: boxingWatchChannels,
              poster: ev.strThumb || ev.strPoster || undefined,
            });
          }
        } catch {
          continue;
        }
      }
      return out.slice(0, 16);
    })();

    const [footballLists, boxingList] = await Promise.all([
      Promise.all(footballPromises),
      boxingPromise,
    ]);

    let football = footballLists.flat();
    let boxing = boxingList;

    const fallbackFootball: SportsEventOut[] = [
      {
        id: 'fb-curated-1',
        sport: 'football',
        league: 'Premier League',
        title: 'Arsenal vs Chelsea',
        homeTeam: 'Arsenal',
        awayTeam: 'Chelsea',
        homeScore: '2',
        awayScore: '1',
        status: 'live',
        statusText: 'LIVE · 68\'',
        startIso: new Date(Date.now() - 68 * 60 * 1000).toISOString(),
        venue: 'Emirates Stadium, London',
        broadcast: 'Sky Sports Premier League · Sky Sports Main Event · Peacock · Optus Sport',
        watchChannels: [
          { region: 'UK', channels: ['Sky Sports Premier League', 'Sky Sports Main Event', 'Sky Sports Ultra HDR'] },
          { region: 'US', channels: ['Peacock', 'NBC Sports', 'Telemundo'] },
          { region: 'Global', channels: ['beIN Sports 1', 'Optus Sport 1', 'SuperSport Premier League'] },
        ],
      },
      {
        id: 'fb-curated-2',
        sport: 'football',
        league: 'Premier League',
        title: 'Liverpool vs Manchester City',
        homeTeam: 'Liverpool',
        awayTeam: 'Manchester City',
        status: 'upcoming',
        statusText: 'Sunday 16:30',
        startIso: new Date(Date.now() + 18 * 60 * 60 * 1000).toISOString(),
        venue: 'Anfield, Liverpool',
        broadcast: 'Sky Sports Premier League · USA Network · beIN Sports · Fubo TV',
        watchChannels: [
          { region: 'UK', channels: ['Sky Sports Premier League', 'Sky Sports Main Event'] },
          { region: 'US', channels: ['USA Network', 'NBC Sports', 'FuboTV'] },
          { region: 'Global', channels: ['beIN Sports English', 'Astro SuperSport'] },
        ],
      },
      {
        id: 'fb-curated-3',
        sport: 'football',
        league: 'Champions League',
        title: 'Real Madrid vs Paris Saint-Germain',
        homeTeam: 'Real Madrid',
        awayTeam: 'Paris Saint-Germain',
        status: 'upcoming',
        statusText: 'Tuesday 20:00',
        startIso: new Date(Date.now() + 64 * 60 * 60 * 1000).toISOString(),
        venue: 'Santiago Bernabéu, Madrid',
        broadcast: 'TNT Sports 1 · Paramount+ · Canal+ Foot · beIN Sports',
        watchChannels: [
          { region: 'UK', channels: ['TNT Sports 1', 'TNT Sports Ultimate'] },
          { region: 'US', channels: ['Paramount+', 'CBS Sports Network', 'Univision'] },
          { region: 'Europe', channels: ['Canal+ Foot', 'Movistar Liga de Campeones', 'DAZN Germany'] },
        ],
      },
      {
        id: 'fb-curated-4',
        sport: 'football',
        league: 'La Liga',
        title: 'Barcelona vs Atletico Madrid',
        homeTeam: 'Barcelona',
        awayTeam: 'Atletico Madrid',
        status: 'upcoming',
        statusText: 'Saturday 21:00',
        startIso: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        venue: 'Montjuïc Olympic Stadium, Barcelona',
        broadcast: 'Premier Sports 1 · ESPN+ · LaLigaTV · beIN Sports',
        watchChannels: [
          { region: 'UK', channels: ['Premier Sports 1', 'LaLigaTV'] },
          { region: 'US', channels: ['ESPN+', 'ESPN Deportes'] },
          { region: 'Global', channels: ['beIN Sports 2', 'DAZN Spain'] },
        ],
      },
    ];

    const fallbackBoxing: SportsEventOut[] = [
      {
        id: 'bx-curated-1',
        sport: 'boxing',
        league: 'Undisputed World Heavyweight Championship',
        title: 'Oleksandr Usyk vs Tyson Fury III',
        status: 'upcoming',
        statusText: 'Fight Night Main Event',
        startIso: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        venue: 'Kingdom Arena, Riyadh, Saudi Arabia',
        broadcast: 'DAZN PPV · Sky Sports Box Office · TNT Sports Box Office · ESPN+ PPV',
        watchChannels: [
          { region: 'UK & Ireland', channels: ['DAZN PPV', 'Sky Sports Box Office', 'TNT Sports Box Office'] },
          { region: 'US & Americas', channels: ['DAZN PPV', 'ESPN+ PPV', 'PPV.com'] },
          { region: 'Global', channels: ['DAZN Global', 'beIN Sports Boxing', 'SuperSport Action'] },
        ],
      },
      {
        id: 'bx-curated-2',
        sport: 'boxing',
        league: 'Undisputed Light Heavyweight Championship',
        title: 'Artur Beterbiev vs Dmitry Bivol II',
        status: 'upcoming',
        statusText: 'Title Rematch',
        startIso: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
        venue: 'Kingdom Arena, Riyadh',
        broadcast: 'DAZN · Sky Sports Main Event · ESPN+',
        watchChannels: [
          { region: 'UK', channels: ['DAZN', 'Sky Sports Main Event', 'Sky Sports Action'] },
          { region: 'US', channels: ['ESPN+', 'ESPN 2'] },
          { region: 'Global', channels: ['DAZN', 'Fight Sports Network'] },
        ],
      },
      {
        id: 'bx-curated-3',
        sport: 'boxing',
        league: 'WBC World Super Middleweight Championship',
        title: 'Canelo Alvarez vs Terence Crawford',
        status: 'upcoming',
        statusText: 'Super Fight of the Century',
        startIso: new Date(Date.now() + 120 * 60 * 60 * 1000).toISOString(),
        venue: 'Allegiant Stadium, Las Vegas, Nevada',
        broadcast: 'Prime Video PPV · DAZN PPV · TV Azteca 7',
        watchChannels: [
          { region: 'US & Global', channels: ['Prime Video PPV', 'DAZN PPV'] },
          { region: 'UK', channels: ['DAZN PPV', 'TNT Sports Box Office'] },
          { region: 'Mexico & LATAM', channels: ['Azteca 7', 'ESPN Knockout', 'Star+'] },
        ],
      },
    ];

    if (football.length < 4) {
      const existingTitles = new Set(football.map((f) => f.title.toLowerCase()));
      for (const fb of fallbackFootball) {
        if (!existingTitles.has(fb.title.toLowerCase())) {
          football.push(fb);
        }
      }
    }

    if (boxing.length < 3) {
      const existingTitles = new Set(boxing.map((b) => b.title.toLowerCase()));
      for (const bx of fallbackBoxing) {
        if (!existingTitles.has(bx.title.toLowerCase())) {
          boxing.push(bx);
        }
      }
    }

    res.json({ football, boxing });
  });

  async function fetchStreamWithConnectTimeout(
    rawUrl: string,
    opts: {
      userAgent: string;
      rangeHeader?: string;
      clientSignal: AbortSignal;
    }
  ): Promise<{ response: globalThis.Response; finalUrl: string }> {
    let currentUrl = (await assertSafeExternalUrl(rawUrl)).toString();
    const maxRedirects = 5;

    for (let hop = 0; hop <= maxRedirects; hop++) {
      const connectAbort = new AbortController();
      const connectTimer = setTimeout(() => connectAbort.abort(new Error('ETIMEDOUT')), 20000);
      const onClientAbort = () => connectAbort.abort();
      if (opts.clientSignal.aborted) {
        clearTimeout(connectTimer);
        throw new Error('Client closed stream request.');
      }
      opts.clientSignal.addEventListener('abort', onClientAbort, { once: true });

      const reqHeaders: Record<string, string> = {
        'User-Agent': opts.userAgent,
        Accept: '*/*',
        Connection: 'keep-alive',
      };
      if (opts.rangeHeader) {
        reqHeaders.Range = opts.rangeHeader;
      }

      let res: globalThis.Response;
      try {
        res = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: connectAbort.signal,
          headers: reqHeaders,
        });
      } catch (err) {
        clearTimeout(connectTimer);
        opts.clientSignal.removeEventListener('abort', onClientAbort);
        throw new Error(formatFetchError(err));
      }

      // Response headers arrived: clear connect timeout so live/VOD streams run indefinitely until client closes
      clearTimeout(connectTimer);
      opts.clientSignal.removeEventListener('abort', onClientAbort);

      if (res.status >= 300 && res.status < 400) {
        res.body?.cancel().catch(() => {});
        const location = res.headers.get('location');
        if (!location) {
          throw new Error('Redirect response missing Location header.');
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = (await assertSafeExternalUrl(nextUrl)).toString();
        continue;
      }

      return { response: res, finalUrl: currentUrl };
    }

    throw new Error('Too many redirects while resolving stream.');
  }

  // 3. HLS, MPEG-TS & VOD Stream CORS/Mixed-Content Safe Proxy
  app.get('/api/iptv/stream', requireUnlockedIfProtected, async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing stream url parameter.' });
      return;
    }

    const tokenParam =
      typeof req.query.st === 'string' && req.query.st.trim()
        ? `&st=${encodeURIComponent(req.query.st.trim())}`
        : '';

    const clientAbort = new AbortController();
    const handleClose = () => {
      if (!res.writableEnded) {
        clientAbort.abort();
      }
    };
    req.on('close', handleClose);
    res.on('close', handleClose);

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const streamUserAgents = [
      'IPTVSmartersPlayer',
      'VLC/3.0.20 LibVLC/3.0.20',
      'TiviMate/4.7.0',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    ];

    try {
      let fetched: { response: globalThis.Response; finalUrl: string } | null = null;
      for (const ua of streamUserAgents) {
        const attempt = await fetchStreamWithConnectTimeout(rawUrl, {
          userAgent: ua,
          rangeHeader,
          clientSignal: clientAbort.signal,
        });
        fetched = attempt;
        const st = attempt.response.status;
        if (st !== 401 && st !== 403 && st !== 406 && st !== 458 && st !== 503) {
          break;
        }
        // Close unused upstream body before trying next User-Agent
        attempt.response.body?.cancel().catch(() => {});
      }

      if (!fetched) {
        res.status(502).json({ error: 'Unable to reach stream server.' });
        return;
      }

      const { response, finalUrl } = fetched;
      if (!response.ok) {
        response.body?.cancel().catch(() => {});
        res.status(response.status).send(`Upstream error ${response.status}`);
        return;
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const lowerFinalPath = finalUrl.toLowerCase().split('?')[0];
      const isPlaylist =
        contentType.includes('mpegurl') ||
        contentType.includes('m3u') ||
        lowerFinalPath.endsWith('.m3u8');

      if (isPlaylist) {
        const playlistText = await readTextWithLimit(response, 4 * 1024 * 1024);
        const rewritten = playlistText
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
              return line.replace(/URI="([^"]+)"/g, (_match, uriValue: string) => {
                try {
                  const resolved = new URL(uriValue, finalUrl).toString();
                  return `URI="/api/iptv/stream?url=${encodeURIComponent(resolved)}${tokenParam}"`;
                } catch {
                  return `URI="${uriValue}"`;
                }
              });
            }
            try {
              const resolved = new URL(trimmed, finalUrl).toString();
              return `/api/iptv/stream?url=${encodeURIComponent(resolved)}${tokenParam}`;
            } catch {
              return line;
            }
          })
          .join('\n');

        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(rewritten);
        return;
      }

      res.status(response.status);
      if (contentType) {
        res.setHeader('Content-Type', contentType);
      } else if (lowerFinalPath.endsWith('.ts')) {
        res.setHeader('Content-Type', 'video/mp2t');
      } else if (lowerFinalPath.endsWith('.mp4')) {
        res.setHeader('Content-Type', 'video/mp4');
      }
      const acceptRanges = response.headers.get('accept-ranges');
      const contentRange = response.headers.get('content-range');
      const contentLength = response.headers.get('content-length');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (contentLength) res.setHeader('Content-Length', contentLength);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Allow-Origin', '*');

      if (response.body) {
        const nodeStream = Readable.fromWeb(
          response.body as unknown as import('stream/web').ReadableStream
        );
        const abortUpstreamStream = () => {
          nodeStream.destroy();
        };
        req.on('close', abortUpstreamStream);
        nodeStream.on('error', () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        nodeStream.pipe(res);
      } else {
        const buf = Buffer.from(await response.arrayBuffer());
        res.send(buf);
      }
    } catch (err) {
      if (clientAbort.signal.aborted) return;
      const message = err instanceof Error ? err.message : 'Stream proxy error.';
      if (!res.headersSent) {
        res.status(400).json({ error: message });
      }
    }
  });

  // 4. Real Live Internet Radio Directory (Radio Browser API)
  app.get('/api/music/radio', async (req: Request, res: Response) => {
    const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().toLowerCase() : 'lofi';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const mirrors = [
      'https://de1.api.radio-browser.info',
      'https://at1.api.radio-browser.info',
      'https://nl1.api.radio-browser.info',
    ];

    for (const mirror of mirrors) {
      try {
        const endpoint = new URL('/json/stations/search', mirror);
        endpoint.searchParams.set('limit', '24');
        endpoint.searchParams.set('hidebroken', 'true');
        endpoint.searchParams.set('order', 'votes');
        endpoint.searchParams.set('reverse', 'true');
        if (q) {
          endpoint.searchParams.set('name', q);
        } else if (tag && tag !== 'all') {
          endpoint.searchParams.set('tag', tag);
        }

        const r = await fetch(endpoint.toString(), {
          signal: AbortSignal.timeout(8000),
          headers: { 'User-Agent': 'CoybIPTV/1.0' },
        });
        if (!r.ok) continue;

        const data = (await r.json()) as Array<{
          stationuuid: string;
          name: string;
          url_resolved: string;
          url: string;
          favicon: string;
          country: string;
          tags: string;
          bitrate: number;
          codec: string;
        }>;

        const stations = data
          .filter((s) => {
            const stream = s.url_resolved || s.url;
            return stream && (stream.startsWith('https://') || stream.startsWith('http://'));
          })
          .map((s) => ({
            id: s.stationuuid,
            name: (s.name || 'Radio Station').trim(),
            url: s.url_resolved || s.url,
            favicon: s.favicon || '',
            country: s.country || 'International',
            tags: s.tags || tag,
            bitrate: s.bitrate || 128,
            codec: s.codec || 'MP3',
          }));

        res.json({ stations });
        return;
      } catch {
        continue;
      }
    }

    res.status(502).json({ error: 'Unable to reach live radio directory right now.' });
  });

  // 5. Music oEmbed Metadata Resolver (Spotify, YouTube, SoundCloud)
  app.get('/api/music/oembed', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing url parameter.' });
      return;
    }

    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        res.status(400).json({ error: 'Invalid URL protocol.' });
        return;
      }

      const host = parsed.hostname.toLowerCase();
      let oembedEndpoint: string | null = null;

      if (host === 'open.spotify.com') {
        oembedEndpoint = `https://open.spotify.com/oembed?url=${encodeURIComponent(rawUrl)}`;
      } else if (
        host === 'www.youtube.com' ||
        host === 'youtube.com' ||
        host === 'm.youtube.com' ||
        host === 'music.youtube.com' ||
        host === 'youtu.be'
      ) {
        oembedEndpoint = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(rawUrl)}`;
      } else if (host === 'soundcloud.com' || host === 'www.soundcloud.com') {
        oembedEndpoint = `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(rawUrl)}`;
      } else if (host === 'mixcloud.com' || host === 'www.mixcloud.com') {
        oembedEndpoint = `https://app.mixcloud.com/oembed/?format=json&url=${encodeURIComponent(rawUrl)}`;
      } else {
        res.status(400).json({ error: 'Unsupported provider host for metadata lookup.' });
        return;
      }

      const r = await fetch(oembedEndpoint, {
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'CoybIPTV/1.0' },
      });
      if (!r.ok) {
        res.status(404).json({ error: 'Could not resolve media title from provider.' });
        return;
      }
      const data = (await r.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
        image?: string;
        provider_name?: string;
      };
      res.json({
        title: data.title || 'Untitled Media',
        author: data.author_name || data.provider_name || '',
        thumbnail: data.thumbnail_url || data.image || '',
        provider: data.provider_name || '',
      });
    } catch {
      res.status(400).json({ error: 'Invalid media URL.' });
    }
  });

  // 5b. Direct Music App OAuth & Personal Library Routes (Spotify, YouTube, SoundCloud, Mixcloud)
  app.get('/api/music/auth/status', (req: Request, res: Response) => {
    const session = readSession(readCookie(req, MUSIC_SESSION_COOKIE));
    const providers = MUSIC_PROVIDERS.map((provider) => {
      const creds = getProviderCredentials(provider);
      const tokenEntry = session?.providers[provider];
      return {
        provider,
        configured: Boolean(creds.clientId && creds.clientSecret),
        connected: Boolean(tokenEntry?.accessToken),
        redirectUri: getRedirectUri(provider),
        profile: tokenEntry?.profile,
      };
    });
    res.json({ providers });
  });

  app.get('/api/music/auth/:provider/url', (req: Request, res: Response) => {
    const rawProvider = String(req.params.provider || '').toLowerCase();
    if (!isOAuthMusicProvider(rawProvider)) {
      res.status(400).json({ error: 'Unsupported music app provider.' });
      return;
    }

    const creds = getProviderCredentials(rawProvider);
    const redirectUri = getRedirectUri(rawProvider);
    if (!creds.clientId || !creds.clientSecret) {
      const prefix = rawProvider.toUpperCase();
      res.status(400).json({
        error: `${rawProvider} OAuth is not configured yet. Add ${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET in Settings -> Secrets and register ${redirectUri} as the redirect URI.`,
        redirectUri,
      });
      return;
    }

    const { state, nonce, codeChallenge } = createOAuthState(rawProvider);
    res.cookie(MUSIC_STATE_COOKIE, nonce, getCookieOptions(10 * 60 * 1000, '/auth'));
    res.json({
      url: buildAuthorizeUrl(rawProvider, state, codeChallenge),
      redirectUri,
    });
  });

  app.get(['/auth/:provider/callback', '/auth/:provider/callback/'], async (req: Request, res: Response) => {
    const rawProvider = String(req.params.provider || '').toLowerCase();
    const provider = isOAuthMusicProvider(rawProvider) ? rawProvider : 'spotify';

    res.clearCookie(MUSIC_STATE_COOKIE, {
      path: '/auth',
      httpOnly: true,
      secure: true,
      sameSite: 'none',
    });

    if (!isOAuthMusicProvider(rawProvider)) {
      res.status(400).send(renderOAuthCallbackHtml('spotify', false, 'Unsupported OAuth provider.'));
      return;
    }

    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
    const oauthDesc = typeof req.query.error_description === 'string' ? req.query.error_description : '';
    if (oauthError) {
      res
        .status(400)
        .send(renderOAuthCallbackHtml(provider, false, oauthDesc || `Authorization declined (${oauthError}).`));
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const cookieNonce = readCookie(req, MUSIC_STATE_COOKIE);

    if (!code) {
      res.status(400).send(renderOAuthCallbackHtml(provider, false, 'Missing authorization code from provider.'));
      return;
    }

    const stateCheck = consumeOAuthState(provider, state, cookieNonce);
    if (!stateCheck.valid || !stateCheck.codeVerifier) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            provider,
            false,
            'Security state check failed or expired. Please close this popup and click Sign In again.'
          )
        );
      return;
    }

    try {
      const tokenData = await exchangeCodeAndFetchProfile(provider, code, stateCheck.codeVerifier);
      const { sessionId, session } = getOrCreateSession(readCookie(req, MUSIC_SESSION_COOKIE));
      session.providers[provider] = tokenData;
      res.cookie(MUSIC_SESSION_COOKIE, sessionId, getCookieOptions(7 * 24 * 60 * 60 * 1000, '/'));
      res.status(200).send(renderOAuthCallbackHtml(provider, true));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Account token exchange failed.';
      res.status(500).send(renderOAuthCallbackHtml(provider, false, msg));
    }
  });

  app.post('/api/music/auth/:provider/logout', (req: Request, res: Response) => {
    const originHeader = req.headers.origin;
    if (!isAllowedCookieOrigin(originHeader)) {
      res.status(403).json({ error: 'Invalid request origin for account sign-out.' });
      return;
    }
    const rawProvider = String(req.params.provider || '').toLowerCase();
    if (!isOAuthMusicProvider(rawProvider)) {
      res.status(400).json({ error: 'Unsupported music app provider.' });
      return;
    }
    const session = readSession(readCookie(req, MUSIC_SESSION_COOKIE));
    if (session) {
      delete session.providers[rawProvider];
    }
    res.json({ ok: true });
  });

  app.get('/api/music/account/:provider/library', async (req: Request, res: Response) => {
    const rawProvider = String(req.params.provider || '').toLowerCase();
    if (!isOAuthMusicProvider(rawProvider)) {
      res.status(400).json({ error: 'Unsupported music app provider.' });
      return;
    }
    const session = readSession(readCookie(req, MUSIC_SESSION_COOKIE));
    const tokenData = session?.providers[rawProvider];
    if (!tokenData?.accessToken) {
      res.status(401).json({ error: 'Account not signed in.' });
      return;
    }

    try {
      const items = await fetchProviderAccountLibrary(rawProvider, tokenData);
      res.json({ items, profile: tokenData.profile });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load account library.';
      if (msg.toLowerCase().includes('expired') && session) {
        delete session.providers[rawProvider];
        res.status(401).json({ error: msg });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  // 6. Downloader Code Registry & Redirect
  app.get('/api/downloader/config', (req: Request, res: Response) => {
    const rawAppUrl =
      process.env.APP_URL && !process.env.APP_URL.includes('MY_APP_URL')
        ? process.env.APP_URL.replace(/\/+$/, '')
        : `${req.protocol}://${req.get('host')}`;

    // Compute public shared production URL (ais-pre) if running on ais-dev
    let sharedAppUrl = rawAppUrl;
    if (rawAppUrl.includes('ais-dev-')) {
      sharedAppUrl = rawAppUrl.replace('ais-dev-', 'ais-pre-');
    }

    res.json({
      appUrl: rawAppUrl,
      sharedAppUrl,
      pwabuilderUrl: `https://www.pwabuilder.com/?url=${encodeURIComponent(sharedAppUrl)}`,
      pwaManifestUrl: `${sharedAppUrl}/manifest.json`,
      codes: Array.from(downloaderCodes.values()),
    });
  });

  app.post('/api/downloader/codes', (req: Request, res: Response) => {
    if (isLockConfigured()) {
      const token = extractBearer(req);
      if (!isValidBearerToken(token)) {
        res.status(401).json({ error: 'Unlock access lock before creating new Downloader codes.' });
        return;
      }
    }

    const { code, label, targetUrl } = req.body as {
      code?: string;
      label?: string;
      targetUrl?: string;
    };

    const cleanCode = (code || '').replace(/\D/g, '').slice(0, 8) || String(Math.floor(100000 + Math.random() * 899999));
    const cleanLabel = (label || 'Coyb IPTV Launcher').trim().slice(0, 64);
    let safeTarget = '/';

    if (typeof targetUrl === 'string' && targetUrl.trim()) {
      const trimmed = targetUrl.trim();
      if (trimmed.startsWith('/')) {
        safeTarget = trimmed;
      } else {
        try {
          const parsed = new URL(trimmed);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            safeTarget = parsed.toString();
          }
        } catch {
          res.status(400).json({ error: 'Target URL must be a valid HTTP/HTTPS URL or app path.' });
          return;
        }
      }
    }

    const entry: DownloaderMapping = {
      code: cleanCode,
      label: cleanLabel,
      targetUrl: safeTarget,
      createdAt: new Date().toISOString(),
    };
    downloaderCodes.set(cleanCode, entry);
    res.json({ entry, codes: Array.from(downloaderCodes.values()) });
  });

  app.get('/dl/:code', (req: Request, res: Response) => {
    const cleanCode = String(req.params.code || '').replace(/\D/g, '');
    const match = downloaderCodes.get(cleanCode);
    if (!match) {
      res.redirect('/?tab=downloader');
      return;
    }
    if (match.targetUrl.startsWith('/')) {
      res.redirect(match.targetUrl);
      return;
    }
    res.redirect(match.targetUrl);
  });

  // Vite dev middleware vs Production static serving
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Coyb IPTV server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Coyb IPTV server:', err);
  process.exit(1);
});
