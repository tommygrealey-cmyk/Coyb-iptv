import zlib from 'zlib';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '../public');

if (!fs.existsSync(publicDir)) {
  fs.mkdirSync(publicDir, { recursive: true });
}

function crc32(buf) {
  let crc = 0 ^ -1;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}
const table = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  table[i] = c;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createPng(width, height, drawFn) {
  const rowSize = 1 + width * 4;
  const rawData = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * rowSize;
    rawData[rowOffset] = 0; // Filter: None
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = drawFn(x, y, width, height);
      const pxOffset = rowOffset + 1 + x * 4;
      rawData[pxOffset] = r;
      rawData[pxOffset + 1] = g;
      rawData[pxOffset + 2] = b;
      rawData[pxOffset + 3] = a;
    }
  }

  const deflated = zlib.deflateSync(rawData);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflated),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Distance to rounded rectangle
function roundedRectSdf(x, y, cx, cy, rx, ry, radius) {
  const dx = Math.abs(x - cx) - rx + radius;
  const dy = Math.abs(y - cy) - ry + radius;
  const ax = Math.max(dx, 0);
  const ay = Math.max(dy, 0);
  const outside = Math.sqrt(ax * ax + ay * ay);
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - radius;
}

// Point in triangle test
function pointInTriangle(px, py, x1, y1, x2, y2, x3, y3) {
  const d1 = (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2);
  const d2 = (px - x3) * (y2 - y3) - (x2 - x3) * (py - y3);
  const d3 = (px - x1) * (y3 - y1) - (x3 - x1) * (py - y1);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function renderCoybIcon(isMaskable) {
  return (x, y, w, h) => {
    // Normalize coordinates -1 to 1
    const nx = (x / w) * 2 - 1;
    const ny = (y / h) * 2 - 1;
    const distFromCenter = Math.sqrt(nx * nx + ny * ny);

    // Deep dark background with subtle amber glow from center
    const bgGlow = Math.max(0, 1 - distFromCenter * 0.9);
    let r = Math.round(9 + 25 * bgGlow);
    let g = Math.round(11 + 18 * bgGlow);
    let b = Math.round(15 + 10 * bgGlow);
    let a = 255;

    // Scale factor for content (maskable has 20% safe zone padding)
    const scale = isMaskable ? 0.72 : 0.88;
    const sx = nx / scale;
    const sy = ny / scale;

    // Screen / TV monitor bezel (rounded rectangle)
    // Bezel outer
    const bezelDist = roundedRectSdf(sx, sy, 0, -0.05, 0.72, 0.52, 0.18);
    // Inner display
    const innerDist = roundedRectSdf(sx, sy, 0, -0.05, 0.64, 0.44, 0.12);

    // Stand base
    const standNeck = Math.abs(sx) < 0.08 && sy >= 0.47 && sy <= 0.68;
    const standBase = roundedRectSdf(sx, sy, 0, 0.72, 0.38, 0.06, 0.05);

    if (bezelDist <= 0) {
      if (innerDist <= 0) {
        // Inside TV screen: rich dark violet-black with vibrant amber glow
        const screenGrad = (sy + 0.44) / 0.88;
        r = Math.round(18 + 30 * screenGrad);
        g = Math.round(20 + 20 * screenGrad);
        b = Math.round(28 + 20 * screenGrad);

        // Play button triangle centered in TV screen
        // Triangle vertices in (sx, sy): (-0.18, -0.22), (-0.18, 0.12), (0.22, -0.05)
        const inPlay = pointInTriangle(sx, sy, -0.16, -0.22, -0.16, 0.12, 0.22, -0.05);
        if (inPlay) {
          // Brilliant golden amber gradient
          const triGrad = (sx + 0.16) / 0.38;
          r = Math.round(245 + 10 * triGrad); // #F59E0B
          g = Math.round(158 + 40 * triGrad);
          b = Math.round(11 + 40 * triGrad);
        } else {
          // Play button drop shadow / glow
          const distToPlayCenter = Math.hypot(sx - 0.02, sy + 0.05);
          if (distToPlayCenter < 0.32) {
            const glow = Math.max(0, 1 - distToPlayCenter / 0.32);
            r = Math.min(255, r + Math.round(160 * glow));
            g = Math.min(255, g + Math.round(100 * glow));
            b = Math.min(255, b + Math.round(20 * glow));
          }
        }

        // Live dot in top-right of screen
        const dotDist = Math.hypot(sx - 0.46, sy - -0.32);
        if (dotDist < 0.05) {
          r = 239; // Red-orange Live dot
          g = 68;
          b = 68;
        }
      } else {
        // Bezel metallic border with golden accent
        const bezelGrad = (sy + 0.52) / 1.04;
        r = Math.round(217 * (0.8 + 0.2 * bezelGrad));
        g = Math.round(119 * (0.8 + 0.2 * bezelGrad));
        b = Math.round(6 * (0.8 + 0.2 * bezelGrad));
      }
    } else if (standNeck) {
      r = 180;
      g = 130;
      b = 30;
    } else if (standBase <= 0) {
      r = 217;
      g = 119;
      b = 6;
    }

    return [r, g, b, a];
  };
}

console.log('Generating PWA icons in /public...');

// 192x192 PNG
const png192 = createPng(192, 192, renderCoybIcon(false));
fs.writeFileSync(path.join(publicDir, 'pwa-192x192.png'), png192);

// 512x512 PNG
const png512 = createPng(512, 512, renderCoybIcon(false));
fs.writeFileSync(path.join(publicDir, 'pwa-512x512.png'), png512);

// 512x512 Maskable PNG (with safe padding)
const pngMaskable = createPng(512, 512, renderCoybIcon(true));
fs.writeFileSync(path.join(publicDir, 'pwa-maskable-512x512.png'), pngMaskable);

// Apple touch icon 180x180 PNG
const appleIcon = createPng(180, 180, renderCoybIcon(false));
fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), appleIcon);

// High-resolution SVG icon
const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#141721" />
      <stop offset="100%" stop-color="#090B0F" />
    </linearGradient>
    <linearGradient id="amberGold" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FCD34D" />
      <stop offset="50%" stop-color="#F59E0B" />
      <stop offset="100%" stop-color="#D97706" />
    </linearGradient>
    <linearGradient id="screenBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#1E2333" />
      <stop offset="100%" stop-color="#11141E" />
    </linearGradient>
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="16" result="blur" />
      <feComposite in="SourceGraphic" in2="blur" operator="over" />
    </filter>
  </defs>
  
  <!-- Outer App Background -->
  <rect width="512" height="512" rx="104" fill="url(#bg)" />
  
  <!-- TV Monitor Bezel -->
  <rect x="56" y="74" width="400" height="280" rx="40" fill="none" stroke="url(#amberGold)" stroke-width="8" filter="url(#glow)" />
  <rect x="64" y="82" width="384" height="264" rx="32" fill="url(#screenBg)" />
  
  <!-- TV Stand -->
  <path d="M240 354 L240 404 L272 404 L272 354 Z" fill="url(#amberGold)" />
  <rect x="176" y="404" width="160" height="16" rx="8" fill="url(#amberGold)" />
  
  <!-- Play Icon Triangle -->
  <polygon points="216,160 216,270 330,215" fill="url(#amberGold)" filter="url(#glow)" />
  
  <!-- Live Status Beacon -->
  <circle cx="396" cy="120" r="12" fill="#EF4444" />
  <circle cx="396" cy="120" r="18" fill="none" stroke="#EF4444" stroke-width="2" opacity="0.6">
    <animate attributeName="r" values="12;26;12" dur="2s" repeatCount="indefinite" />
    <animate attributeName="opacity" values="0.8;0;0.8" dur="2s" repeatCount="indefinite" />
  </circle>

  <!-- Coyb IPTV Branding text -->
  <text x="256" y="474" font-family="system-ui, -apple-system, sans-serif" font-size="28" font-weight="800" fill="#F59E0B" letter-spacing="4" text-anchor="middle">COYB IPTV</text>
</svg>`;

fs.writeFileSync(path.join(publicDir, 'icon.svg'), svgContent, 'utf-8');
fs.writeFileSync(path.join(publicDir, 'favicon.ico'), png192); // Basic favicon compatibility

console.log('All icons generated successfully in /public!');
