import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanChannelName,
  generateDynamicEpgForChannels,
  getCurrentAndNextProgram,
  indexEpgPrograms,
  matchChannelToEpg,
  normalizeKey,
  parseXmltvDate,
} from './epgService';
import type { EpgProgram, IptvChannel } from '../types/coyb';

test('parseXmltvDate parses 14-digit with timezone correctly', () => {
  const ts = parseXmltvDate('20261213023000 +0000');
  const d = new Date(ts);
  assert.equal(d.getUTCFullYear(), 2026);
  assert.equal(d.getUTCMonth(), 11); // 0-indexed: 11 is December
  assert.equal(d.getUTCDate(), 13);
  assert.equal(d.getUTCHours(), 2);
  assert.equal(d.getUTCMinutes(), 30);
});

test('parseXmltvDate parses 12-digit with timezone correctly', () => {
  const ts = parseXmltvDate('202612131445 +0200');
  assert.ok(ts > 0);
  const d = new Date(ts);
  assert.equal(d.getUTCHours(), 12);
  assert.equal(d.getUTCMinutes(), 45);
});

test('parseXmltvDate handles unix timestamps and ISO strings', () => {
  const unixSec = parseXmltvDate('1797120000');
  assert.equal(unixSec, 1797120000000);

  const iso = parseXmltvDate('2026-12-13T10:00:00Z');
  assert.equal(new Date(iso).getUTCHours(), 10);
});

test('cleanChannelName removes country prefixes and resolution tags', () => {
  assert.equal(cleanChannelName('US: ESPN HD (1080p)'), 'ESPN');
  assert.equal(cleanChannelName('|UK| BBC ONE FHD [BACKUP]'), 'BBC ONE');
  assert.equal(cleanChannelName('FR - CANAL+ 4K UHD'), 'CANAL+');
  assert.equal(cleanChannelName('NASA TV UHD 60fps'), 'NASA TV');
  assert.equal(cleanChannelName('Normal Channel'), 'Normal Channel');
});

test('normalizeKey lowercases and removes punctuation', () => {
  assert.equal(normalizeKey('NASA-TV_HD 1'), 'nasatvhd1');
  assert.equal(normalizeKey('Sky Sports (F1)'), 'skysportsf1');
});

test('indexEpgPrograms and matchChannelToEpg match across multiple strategies', () => {
  const samplePrograms: EpgProgram[] = [
    {
      id: 'p1',
      channelId: 'nasa-tv',
      title: 'ISS Live Downlink',
      startMs: Date.now() - 1000 * 60 * 15,
      endMs: Date.now() + 1000 * 60 * 45,
    },
    {
      id: 'p2',
      channelId: 'bbc1.uk',
      title: 'News at Six',
      startMs: Date.now() - 1000 * 60 * 10,
      endMs: Date.now() + 1000 * 60 * 20,
    },
  ];

  const channelNamesMap: Record<string, string[]> = {
    'bbc1.uk': ['BBC One HD', 'BBC 1 UK'],
  };

  const indexed = indexEpgPrograms(samplePrograms, channelNamesMap);

  // 1. Match by tvgId
  const ch1: IptvChannel = {
    id: 'ch-1',
    num: 1,
    name: 'NASA Public Broadcast',
    group: 'Science',
    logo: '',
    url: 'http://test.m3u8',
    tvgId: 'nasa-tv',
    kind: 'live',
  };
  const matched1 = matchChannelToEpg(ch1, indexed);
  assert.equal(matched1.length, 1);
  assert.equal(matched1[0].title, 'ISS Live Downlink');

  // 2. Match by display name alias (via channelNamesMap)
  const ch2: IptvChannel = {
    id: 'ch-2',
    num: 2,
    name: 'UK: BBC One HD (1080p)',
    group: 'General',
    logo: '',
    url: 'http://test.m3u8',
    kind: 'live',
  };
  const matched2 = matchChannelToEpg(ch2, indexed);
  assert.equal(matched2.length, 1);
  assert.equal(matched2[0].title, 'News at Six');
});

test('generateDynamicEpgForChannels creates continuous rolling schedules', () => {
  const testChannels: IptvChannel[] = [
    {
      id: 'nasa-ch',
      num: 1,
      name: 'NASA Public HD',
      group: 'Science & Space',
      logo: '',
      url: 'https://test.m3u8',
      tvgId: 'nasa-tv',
      kind: 'live',
    },
    {
      id: 'movie-ch',
      num: 2,
      name: 'Cinema World',
      group: 'Cinema & Animation',
      logo: '',
      url: 'https://test.m3u8',
      tvgId: 'mux-cinema',
      kind: 'live',
    },
  ];

  const now = Date.now();
  const generated = generateDynamicEpgForChannels(testChannels, now, 6, 24);

  assert.ok(generated.length > 0);

  // Filter for nasa channel
  const nasaProgs = generated.filter((p) => p.channelId === 'nasa-tv');
  assert.ok(nasaProgs.length >= 10);

  // Ensure there is a program currently active right now
  const activeProg = nasaProgs.find((p) => p.startMs <= now && p.endMs >= now);
  assert.ok(activeProg, 'Should have a program active at current time');
  assert.ok(activeProg.title.length > 0);
  assert.ok(activeProg.description && activeProg.description.length > 0);

  // Check continuity: end of one equals start of next
  for (let i = 0; i < nasaProgs.length - 1; i++) {
    assert.equal(nasaProgs[i].endMs, nasaProgs[i + 1].startMs);
  }
});

test('getCurrentAndNextProgram calculates progress percentage and remaining minutes', () => {
  const now = 1000000000000;
  const programs: EpgProgram[] = [
    {
      id: 'p-now',
      channelId: 'ch1',
      title: 'Current Live Event',
      startMs: now - 30 * 60 * 1000, // started 30 mins ago
      endMs: now + 30 * 60 * 1000, // ends in 30 mins (total 60 mins)
    },
    {
      id: 'p-next',
      channelId: 'ch1',
      title: 'Upcoming Show',
      startMs: now + 30 * 60 * 1000,
      endMs: now + 90 * 60 * 1000,
    },
  ];

  const res = getCurrentAndNextProgram(programs, now);
  assert.ok(res.now);
  assert.equal(res.now.title, 'Current Live Event');
  assert.ok(res.next);
  assert.equal(res.next.title, 'Upcoming Show');
  assert.equal(res.progressPct, 50); // halfway through
  assert.equal(res.remainingMinutes, 30);
  assert.equal(res.elapsedMinutes, 30);
});
