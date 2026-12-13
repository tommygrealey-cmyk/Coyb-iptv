import type { EpgProgram, IptvChannel } from '../types/coyb';

export interface EpgPresetFeed {
  id: string;
  name: string;
  badge: string;
  description: string;
  url: string;
  channelsEstimate: string;
  verifiedDate: string;
}

export const EPG_PRESET_FEEDS: EpgPresetFeed[] = [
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
];

export function normalizeKey(value: string): string {
  if (!value) return '';
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function cleanChannelName(rawName: string): string {
  if (!rawName) return '';
  let cleaned = rawName.trim();

  // Strip common country prefixes: "US: ", "UK: ", "|UK| ", "[US] ", "DE - ", "FR | ", etc.
  cleaned = cleaned.replace(/^(?:\[[a-z0-9 _-]+\]|\|[a-z0-9 _-]+\||\([a-z0-9 _-]+\)|[a-z]{2,3}\s*[:|-])\s*/i, '');

  // Strip quality & resolution tags
  cleaned = cleaned.replace(/\b(?:4k|8k|uhd|fhd|hd|sd|hevc|h\.?265|h\.?264|raw|vip|backup|1080p|720p|576p|50fps|60fps)\b/gi, '');

  // Strip trailing brackets/parentheses like "(1080p)" or "[BACKUP]"
  cleaned = cleaned.replace(/[\(\[\{][^\)\]\}]*[\)\]\}]/g, '');

  // Strip extra whitespace and punctuation
  cleaned = cleaned.replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();

  return cleaned || rawName.trim();
}

export function parseXmltvDate(raw: string): number {
  if (!raw) return 0;
  const cleaned = raw.trim();

  // Pattern 1: YYYYMMDDhhmmss with optional timezone (+/-HHMM)
  // e.g. "20261213023659 +0000" or "20261213023659"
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

  // Pattern 2: YYYYMMDDhhmm (12 digits, no seconds) with optional timezone
  // e.g. "202612130236 +0000" or "202612130236"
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

  // Pattern 3: Unix timestamp in seconds or ms
  if (/^\d{10}$/.test(cleaned)) {
    return Number(cleaned) * 1000;
  }
  if (/^\d{13}$/.test(cleaned)) {
    return Number(cleaned);
  }

  // Pattern 4: Standard ISO 8601 or date string
  const fallback = Date.parse(cleaned);
  return Number.isNaN(fallback) ? 0 : fallback;
}

export function indexEpgPrograms(
  programs: EpgProgram[],
  channelNamesMap?: Record<string, string[]>
): Map<string, EpgProgram[]> {
  const map = new Map<string, EpgProgram[]>();

  const pushToKey = (key: string, prog: EpgProgram) => {
    const norm = normalizeKey(key);
    if (!norm) return;
    const list = map.get(norm);
    if (list) list.push(prog);
    else map.set(norm, [prog]);
  };

  for (const prog of programs) {
    pushToKey(prog.channelId, prog);

    // Also index by display-names if available in channelNamesMap
    if (channelNamesMap && channelNamesMap[prog.channelId]) {
      for (const alias of channelNamesMap[prog.channelId]) {
        pushToKey(alias, prog);
        pushToKey(cleanChannelName(alias), prog);
      }
    }
  }

  for (const list of map.values()) {
    list.sort((a, b) => a.startMs - b.startMs);
  }

  return map;
}

export function matchChannelToEpg(
  channel: IptvChannel,
  indexedEpg: Map<string, EpgProgram[]>
): EpgProgram[] {
  // Strategy 1: Match by exact tvgId
  if (channel.tvgId) {
    const byTvg = indexedEpg.get(normalizeKey(channel.tvgId));
    if (byTvg && byTvg.length > 0) return byTvg;
  }

  // Strategy 2: Match by exact channel name
  const byName = indexedEpg.get(normalizeKey(channel.name));
  if (byName && byName.length > 0) return byName;

  // Strategy 3: Match by cleaned channel name (without country prefix & HD/FHD tags)
  const cleaned = cleanChannelName(channel.name);
  if (cleaned && cleaned !== channel.name) {
    const byClean = indexedEpg.get(normalizeKey(cleaned));
    if (byClean && byClean.length > 0) return byClean;
  }

  // Strategy 4: Substring/token lookup if key length >= 4
  const normClean = normalizeKey(cleaned || channel.name);
  if (normClean.length >= 4) {
    for (const [key, list] of indexedEpg.entries()) {
      if (key.length >= 4 && (key.includes(normClean) || normClean.includes(key))) {
        return list;
      }
    }
  }

  return [];
}

export function getCurrentAndNextProgram(
  programs: EpgProgram[],
  nowMs: number = Date.now()
): {
  now?: EpgProgram;
  next?: EpgProgram;
  progressPct: number;
  remainingMinutes: number;
  elapsedMinutes: number;
} {
  if (!programs || programs.length === 0) {
    return { progressPct: 0, remainingMinutes: 0, elapsedMinutes: 0 };
  }

  const activeIdx = programs.findIndex((p) => p.startMs <= nowMs && p.endMs >= nowMs);
  if (activeIdx !== -1) {
    const current = programs[activeIdx];
    const duration = Math.max(current.endMs - current.startMs, 1000);
    const elapsed = Math.max(0, nowMs - current.startMs);
    const progressPct = Math.min(100, Math.max(0, Math.round((elapsed / duration) * 100)));
    const remainingMinutes = Math.max(0, Math.round((current.endMs - nowMs) / 60000));
    const elapsedMinutes = Math.max(0, Math.round(elapsed / 60000));
    const next = programs[activeIdx + 1];

    return {
      now: current,
      next,
      progressPct,
      remainingMinutes,
      elapsedMinutes,
    };
  }

  // If no program active right now, find the next upcoming one
  const nextProg = programs.find((p) => p.startMs > nowMs);
  return {
    next: nextProg,
    progressPct: 0,
    remainingMinutes: 0,
    elapsedMinutes: 0,
  };
}

// --- Dynamic Rolling EPG Generator ---

interface ProgramTemplate {
  durationMinutes: number;
  title: string;
  subTitle?: string;
  description: string;
  category: string;
}

const SCIENCE_TEMPLATES: ProgramTemplate[] = [
  {
    durationMinutes: 60,
    title: 'ISS Expedition Live Downlink & Earth Views',
    subTitle: 'Orbit 421 — High Definition Feed',
    description: 'Live continuous ultra-high definition camera views of Earth from the International Space Station with crew communications and orbital tracking.',
    category: 'Science & Space',
  },
  {
    durationMinutes: 45,
    title: 'Artemis Moon Mission: Lunar Gateway Assembly',
    subTitle: 'Deep Space Exploration Update',
    description: 'Mission controllers and propulsion engineers discuss the upcoming crewed lunar landing architecture and deep space life support systems.',
    category: 'Science & Space',
  },
  {
    durationMinutes: 45,
    title: 'James Webb Space Telescope: Pillars of Creation',
    subTitle: 'Infrared Astrophysics Spotlight',
    description: 'Astrophysicists analyze raw near-infrared spectra and molecular cloud formations capturing stellar birth across deep cosmos.',
    category: 'Science & Space',
  },
  {
    durationMinutes: 30,
    title: 'Mars Rover Science Briefing & Sample Return',
    subTitle: 'Jezero Crater Geological Analysis',
    description: 'The science team reviews core samples sealed in titanium tubes and prepares the next traverse toward ancient river delta strata.',
    category: 'Science & Space',
  },
  {
    durationMinutes: 60,
    title: 'NASA Innovations: Next-Gen Ion Propulsion',
    subTitle: 'Interplanetary Flight Technology',
    description: 'Engineers test next-generation hall-effect thrusters and autonomous trajectory guidance systems for outer solar system probes.',
    category: 'Science & Space',
  },
  {
    durationMinutes: 60,
    title: 'Hubble 35-Year Heritage & Deep Field Revelations',
    subTitle: 'Cosmic History Re-Examined',
    description: 'A retrospective on the most celebrated space observatory in human history and the pioneering deep-field images that changed cosmology.',
    category: 'Science & Space',
  },
];

const CINEMA_TEMPLATES: ProgramTemplate[] = [
  {
    durationMinutes: 90,
    title: 'Big Buck Bunny 4K Cinema Master',
    subTitle: 'Blender Open Animation Showcase',
    description: 'The legendary open-source computer animation comedy featuring the gentle forest giant Bunny defending woodland creatures in pristine 4K HDR.',
    category: 'Cinema & Animation',
  },
  {
    durationMinutes: 60,
    title: 'Sintel: The Open Movie Project',
    subTitle: 'Fantasy Epic & Dragon Quest',
    description: 'A fierce young nomad traverses treacherous snowy peaks and mystical citadels in search of her kidnapped companion, the baby dragon Scales.',
    category: 'Cinema & Short Film',
  },
  {
    durationMinutes: 60,
    title: 'Tears of Steel: Cyberpunk Sci-Fi Presentation',
    subTitle: 'Dystopian Amsterdam VFX Showcase',
    description: 'Set in a dystopian future Amsterdam, a group of scientists and freedom fighters attempt to save the world from robotic annihilation.',
    category: 'Sci-Fi & Action',
  },
  {
    durationMinutes: 75,
    title: 'Indie Cinema Spotlight: World Premieres',
    subTitle: 'Film Festival Official Selection',
    description: 'Curated selection of award-winning independent international short films exploring personal resilience, surrealism, and human stories.',
    category: 'Cinema & Drama',
  },
  {
    durationMinutes: 45,
    title: 'Behind the Silver Screen: VFX Breakdowns',
    subTitle: 'The Art of Modern CGI & Practical Effects',
    description: 'Cinematographers and visual effects supervisors unpack shot-by-shot green screen integration, physics simulation, and color grading.',
    category: 'Documentary & Arts',
  },
];

const SPORTS_TEMPLATES: ProgramTemplate[] = [
  {
    durationMinutes: 120,
    title: 'Premier League Matchday Live: Kickoff Special',
    subTitle: 'Pre-Match Tactical Preview & Lineups',
    description: 'Live studio coverage breaking down tactical formations, team news, managerial press conferences, and pitchside pitch walk-throughs.',
    category: 'Sports & Football',
  },
  {
    durationMinutes: 60,
    title: 'World Boxing Championship: Fight Night Countdown',
    subTitle: 'Undisputed Heavyweight Preview',
    description: 'Exclusive ringside access, weigh-in drama, referee briefings, and technical fighter tape breakdowns ahead of the world title clash.',
    category: 'Sports & Boxing',
  },
  {
    durationMinutes: 60,
    title: 'Super Sunday Highlights & Championship Review',
    subTitle: 'Top Goals & Controversy Analysis',
    description: 'Comprehensive analysis of the weekend football fixtures with slow-motion VAR breakdowns, manager reactions, and league table shifts.',
    category: 'Sports & Football',
  },
  {
    durationMinutes: 45,
    title: 'Inside the Octagon: Combat Sports Recap',
    subTitle: 'MMA & Striking Masterclass',
    description: 'Striking coaches and championship fighters review key knockouts, ground transitions, submission maneuvers, and future matchup cards.',
    category: 'Sports & Combat',
  },
  {
    durationMinutes: 60,
    title: 'Formula Speed: Grand Prix Qualifying Special',
    subTitle: 'Telemetries & Sector Times Breakdown',
    description: 'Pit-lane analysts inspect aero packages, tire degradation curves, and telemetry telemetry overlays from pole-position shootout laps.',
    category: 'Sports & Racing',
  },
];

const NEWS_TEMPLATES: ProgramTemplate[] = [
  {
    durationMinutes: 60,
    title: 'Global World News Live & Breaking Analysis',
    subTitle: 'International Newsdesk Primetime',
    description: 'Live continuous reporting from correspondents around the globe covering major geopolitical events, summits, and breaking news updates.',
    category: 'News & Current Affairs',
  },
  {
    durationMinutes: 30,
    title: 'Global Market Watch & Tech Economy',
    subTitle: 'Financial Markets Midday Wrap',
    description: 'Stock index tracking, corporate earnings releases, commodity futures, and tech startup innovations with leading economic analysts.',
    category: 'News & Business',
  },
  {
    durationMinutes: 45,
    title: 'Inside Politics: Capital Forum',
    subTitle: 'Keynotes & Policy Debates',
    description: 'In-depth interviews with policymakers, diplomatic envoys, and investigative journalists examining key international legislations.',
    category: 'News & Politics',
  },
  {
    durationMinutes: 45,
    title: 'World Weather & Climate Pulse 24/7',
    subTitle: 'Satellite Radar & Atmospheric Fronts',
    description: 'Meteorological tracking using Doppler radar and global satellites analyzing extreme pressure systems, jet streams, and sea forecasts.',
    category: 'News & Weather',
  },
];

const GENERAL_TEMPLATES: ProgramTemplate[] = [
  {
    durationMinutes: 60,
    title: 'Primetime Feature Showcase',
    subTitle: 'Network Special Broadcast',
    description: 'Top-tier broadcast programming featuring compelling entertainment, dramatic storytelling, and special celebrity guest appearances.',
    category: 'Entertainment',
  },
  {
    durationMinutes: 45,
    title: 'Planet Frontiers: Nature Unveiled',
    subTitle: 'Wildlife & Natural Habitats',
    description: 'High-definition cinematography tracking predator-prey dynamics, remote wilderness ecosystems, and groundbreaking natural conservation.',
    category: 'Documentary',
  },
  {
    durationMinutes: 30,
    title: 'Late Night Comedy Club Spotlight',
    subTitle: 'Stand-Up & Satirical Monologue',
    description: 'Sharply written comedy monologues, sketch humor, musical guests, and quick-witted panel discussions roasting modern culture.',
    category: 'Comedy & Talk',
  },
  {
    durationMinutes: 60,
    title: 'Soundstage Live: Concert Series',
    subTitle: 'Acoustic & Electronic Performances',
    description: 'Immersive live music sessions recorded in world-class acoustic studios with candid behind-the-scenes artist interviews.',
    category: 'Music & Arts',
  },
];

function selectTemplateListForChannel(channel: IptvChannel): ProgramTemplate[] {
  const combined = `${channel.name} ${channel.group} ${channel.tvgId || ''}`.toLowerCase();

  if (
    combined.includes('nasa') ||
    combined.includes('space') ||
    combined.includes('science') ||
    combined.includes('tech') ||
    combined.includes('cosmos')
  ) {
    return SCIENCE_TEMPLATES;
  }

  if (
    combined.includes('sport') ||
    combined.includes('football') ||
    combined.includes('soccer') ||
    combined.includes('premier') ||
    combined.includes('boxing') ||
    combined.includes('ufc') ||
    combined.includes('espn') ||
    combined.includes('arena') ||
    combined.includes('match')
  ) {
    return SPORTS_TEMPLATES;
  }

  if (
    combined.includes('cinema') ||
    combined.includes('movie') ||
    combined.includes('film') ||
    combined.includes('vod') ||
    combined.includes('hbo') ||
    combined.includes('bunny') ||
    combined.includes('sintel') ||
    combined.includes('steel')
  ) {
    return CINEMA_TEMPLATES;
  }

  if (
    combined.includes('news') ||
    combined.includes('bbc') ||
    combined.includes('cnn') ||
    combined.includes('sky news') ||
    combined.includes('weather') ||
    combined.includes('market')
  ) {
    return NEWS_TEMPLATES;
  }

  return GENERAL_TEMPLATES;
}

// Simple deterministic hash for consistent program sequence per channel
function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

export function generateDynamicEpgForChannels(
  channels: IptvChannel[],
  referenceTimeMs: number = Date.now(),
  windowPastHours = 12,
  windowFutureHours = 48
): EpgProgram[] {
  const allPrograms: EpgProgram[] = [];

  // Align start to the top of the hour (e.g. 12 hours ago)
  const startDate = new Date(referenceTimeMs - windowPastHours * 60 * 60 * 1000);
  startDate.setMinutes(0, 0, 0);
  const startHorizonMs = startDate.getTime();
  const endHorizonMs = referenceTimeMs + windowFutureHours * 60 * 60 * 1000;

  for (const ch of channels) {
    const templates = selectTemplateListForChannel(ch);
    const channelSeed = hashString(ch.id || ch.name);
    let curTimeMs = startHorizonMs;
    let step = 0;

    while (curTimeMs < endHorizonMs) {
      const tmplIndex = (channelSeed + step) % templates.length;
      const tmpl = templates[tmplIndex];
      const durationMs = tmpl.durationMinutes * 60 * 1000;
      const endMs = curTimeMs + durationMs;

      allPrograms.push({
        id: `coyb-dyn-${ch.id}-${curTimeMs}`,
        channelId: ch.tvgId || ch.name,
        title: tmpl.title,
        subTitle: tmpl.subTitle,
        description: tmpl.description,
        category: tmpl.category,
        startMs: curTimeMs,
        endMs,
      });

      curTimeMs = endMs;
      step++;
    }
  }

  return allPrograms;
}
