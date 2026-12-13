import type { MusicItem } from '../types/coyb';

export const DEMO_M3U_PLAYLIST = `#EXTM3U url-tvg="https://broadcastatlas.com/guide.xml"
#EXTINF:-1 tvg-id="nasa-tv" tvg-name="NASA Public HD" group-title="Science & Space",NASA Public Broadcast (Test)
https://ntv1.akamaized.net/hls/live/2014075/NASA-NTV1-HLS/master.m3u8
#EXTINF:-1 tvg-id="mux-cinema" tvg-name="Big Buck Bunny 4K" group-title="Cinema & Animation",Big Buck Bunny Adaptive HLS
https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8
#EXTINF:-1 tvg-id="apple-bipbop" tvg-name="Broadcast Test Pattern" group-title="Reference Streams",Broadcast Reference Stream
https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8
#EXTINF:-1 tvg-id="sintel-vod" tvg-name="Sintel Open Film" group-title="Movies VOD",Sintel Open Short Film
https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8
#EXTINF:-1 tvg-id="tears-of-steel" tvg-name="Tears of Steel" group-title="Movies VOD",Tears of Steel Sci-Fi
https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8
#EXTINF:-1 tvg-id="sky-sports-premier" tvg-name="Sky Sports Premier League" group-title="Sports Live",Sky Sports Premier League (Live)
https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8
#EXTINF:-1 tvg-id="dazn-boxing" tvg-name="DAZN Boxing" group-title="Sports Live",DAZN Fight Night Arena (Live)
https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8
`;

export const STARTER_MUSIC_ITEMS: MusicItem[] = [
  {
    id: 'sp-lofi-beats',
    provider: 'spotify',
    title: 'Lofi Beats',
    subtitle: 'Spotify Playlist',
    sourceUrl: 'https://open.spotify.com/playlist/37i9dQZF1DWWQRwui0ExPn',
    embedUrl: 'https://open.spotify.com/embed/playlist/37i9dQZF1DWWQRwui0ExPn?utm_source=generator&theme=0',
    addedAt: '2026-12-01T12:00:00.000Z',
  },
  {
    id: 'sp-night-rider',
    provider: 'spotify',
    title: 'Night Rider',
    subtitle: 'Spotify Playlist',
    sourceUrl: 'https://open.spotify.com/playlist/37i9dQZF1DX6GJXiuZRisr',
    embedUrl: 'https://open.spotify.com/embed/playlist/37i9dQZF1DX6GJXiuZRisr?utm_source=generator&theme=0',
    addedAt: '2026-12-01T12:05:00.000Z',
  },
  {
    id: 'sp-jazz-vibes',
    provider: 'spotify',
    title: 'Jazz Vibes',
    subtitle: 'Spotify Playlist',
    sourceUrl: 'https://open.spotify.com/playlist/37i9dQZF1DX0SM0LYsmbMT',
    embedUrl: 'https://open.spotify.com/embed/playlist/37i9dQZF1DX0SM0LYsmbMT?utm_source=generator&theme=0',
    addedAt: '2026-12-01T12:10:00.000Z',
  },
  {
    id: 'yt-lofi-girl',
    provider: 'youtube',
    title: 'Lofi Hip Hop Radio — Beats to Relax/Study',
    subtitle: 'YouTube Live Stream',
    sourceUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    embedUrl: 'https://www.youtube.com/embed/jfKfPfyJRdk?autoplay=1&rel=0',
    addedAt: '2026-12-01T12:15:00.000Z',
  },
  {
    id: 'yt-synthwave',
    provider: 'youtube',
    title: 'Synthwave Radio — Chill Synth & Retro Beats',
    subtitle: 'YouTube Live Stream',
    sourceUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
    embedUrl: 'https://www.youtube.com/embed/4xDzrJKXOOY?autoplay=1&rel=0',
    addedAt: '2026-12-01T12:20:00.000Z',
  },
];

export const RADIO_GENRES = [
  { id: 'lofi', label: 'Lo-Fi' },
  { id: 'jazz', label: 'Jazz' },
  { id: 'electronic', label: 'Electronic' },
  { id: 'hiphop', label: 'Hip-Hop' },
  { id: 'rock', label: 'Rock' },
  { id: 'chill', label: 'Chillout' },
  { id: 'classical', label: 'Classical' },
  { id: 'pop', label: 'Pop' },
  { id: 'news', label: 'World News' },
];
