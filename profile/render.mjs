import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const root = process.cwd();
const configPath = path.join(root, 'profile/config.json');
const dataPath = path.join(root, 'profile/data/github.json');
const cardsDir = path.join(root, 'profile/cards');

const config = JSON.parse((await fs.readFile(configPath, 'utf8')).replace(/^\uFEFF/, ''));

const THEMES = config.colors || {
  light: {
    card: '#FBF3EC',
    border: '#EAD3CC',
    text: '#1E0B0C',
    secondary: '#7A5E5A',
    squares: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
    portrait: ['#520407', '#8A090D', '#BA0F14', '#E1141A', '#EC766D', '#F3A198', '#F7C6BF'],
  },
  dark: {
    card: '#140A0B',
    border: '#2E1A1C',
    text: '#FBF3EC',
    secondary: '#A98F8B',
    squares: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
    portrait: ['#3D0A0E', '#5A0D12', '#821016', '#B3131A', '#E1141A', '#FF5A5E', '#FFA19E'],
  },
};

const LOOP_SECONDS = 12;

// ---------------------------------------------------------------------------
// Load source JetBrains Mono .woff2 files once for per-card subsetting
// ---------------------------------------------------------------------------
const fontDir = path.join(root, 'node_modules/@fontsource/jetbrains-mono/files');
const FONT_SUBSETS = [
  {
    name: 'vietnamese',
    range: 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB',
    test: /[\u0102-\u0103\u0110-\u0111\u0128-\u0129\u0168-\u0169\u01A0-\u01A1\u01AF-\u01B0\u0300-\u0309\u0323\u0329\u1EA0-\u1EF9\u20AB]/,
  },
  {
    name: 'latin-ext',
    range: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
    test: /[\u0100-\u02FF\u1D00-\u1EFF\u2020\u20A0-\u20C0\u2113\u2C60-\u2C7F\uA720-\uA7FF]/,
  },
  {
    name: 'latin',
    range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
    test: /[\u0000-\u00FF\u2000-\u206F\u2190-\u21FF\u2212\u2215]/,
  },
];

const fontBuffers = new Map();
for (const sub of FONT_SUBSETS) {
  for (const weight of [400, 700]) {
    const filePath = path.join(fontDir, `jetbrains-mono-${sub.name}-${weight}-normal.woff2`);
    fontBuffers.set(`${sub.name}-${weight}`, await fs.readFile(filePath));
  }
}

async function buildFontFaceCss(usedText, usedWeights) {
  const uniqueChars = [...new Set(usedText)].join('');
  if (!uniqueChars) return '';
  const rules = [];
  for (const weight of usedWeights) {
    for (const sub of FONT_SUBSETS) {
      if (!sub.test.test(uniqueChars)) continue;
      const srcBuf = fontBuffers.get(`${sub.name}-${weight}`);
      const subsetBuf = await subsetFont(srcBuf, uniqueChars, { targetFormat: 'woff2' });
      const b64 = subsetBuf.toString('base64');
      rules.push(
        `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:${weight};src:url('data:font/woff2;base64,${b64}') format('woff2');unicode-range:${sub.range};}`
      );
    }
  }
  return rules.join('');
}

// ---------------------------------------------------------------------------
// Text & SVG Helpers
// ---------------------------------------------------------------------------
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  }[c]));

function createTextCollector() {
  const chars = [];
  const weights = new Set([400]);
  const text = (str, x, y, size, fill, opts = {}) => {
    const s = String(str ?? '');
    chars.push(s);
    const weight = opts.weight || 400;
    weights.add(weight);
    const anchor = opts.anchor ? ` text-anchor="${opts.anchor}"` : '';
    const cls = opts.cls ? ` class="${opts.cls}"` : '';
    const style = opts.style ? ` style="${opts.style}"` : '';
    const ls = opts.letterSpacing ? ` letter-spacing="${opts.letterSpacing}"` : '';
    return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor}${cls}${style}${ls}>${esc(s)}</text>`;
  };
  return {
    text,
    getChars: () => chars.join(''),
    getWeights: () => [...weights].sort((a, b) => a - b),
  };
}

function wrapText(str, maxChars) {
  const words = String(str ?? '').trim().split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (!line) {
      line = w;
    } else if (line.length + 1 + w.length <= maxChars) {
      line += ` ${w}`;
    } else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function shortHash(text) {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 7);
}

function seededRand(seed) {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 10000) / 10000;
  };
}

async function wrapSvg({ w, h, theme, title, body, collector, extraCss = '', badge = '' }) {
  const t = THEMES[theme];
  const headerText = title ? collector.text(title, 46, 36, 13, t.secondary, { weight: 700, letterSpacing: '1.2' }) : '';
  const badgeSvg = badge
    ? `<g><rect x="${w - 146}" y="18" width="114" height="24" rx="5" fill="${t.squares[0]}" stroke="${t.border}"/><rect x="${w - 137}" y="27" width="6" height="6" rx="1" fill="${t.squares[3]}"/>${collector.text(badge, w - 125, 34, 10, t.secondary, { weight: 700 })}</g>`
    : '';
  const fontCss = await buildFontFaceCss(collector.getChars(), collector.getWeights());
  const baseCss = `
    ${fontCss}
    text{font-family:'JetBrains Mono',monospace}
    .pop,.flip,.drop,.draw,.fade{transform-box:fill-box;transform-origin:center}
    .pop{animation:pop ${LOOP_SECONDS}s cubic-bezier(0.22,1,0.36,1) infinite backwards}
    .flip{animation:flipIn ${LOOP_SECONDS}s cubic-bezier(0.22,1,0.36,1) infinite backwards}
    .drop{animation:dropIn ${LOOP_SECONDS}s cubic-bezier(0.22,1,0.36,1) infinite backwards}
    .fade{animation:fadeIn ${LOOP_SECONDS}s ease-out infinite backwards}
    @keyframes pop{
      0%,2%{opacity:0;transform:scale(0.35)}
      8%,84%{opacity:1;transform:scale(1)}
      92%,100%{opacity:0;transform:scale(0.35)}
    }
    @keyframes flipIn{
      0%,2%{opacity:0;transform:scaleX(0.05)}
      9%,84%{opacity:1;transform:scaleX(1)}
      92%,100%{opacity:0;transform:scaleX(0.05)}
    }
    @keyframes dropIn{
      0%,2%{opacity:0;transform:translateY(-22px) scale(0.88)}
      9%,84%{opacity:1;transform:translateY(0) scale(1)}
      92%,100%{opacity:0;transform:translateY(8px) scale(0.88)}
    }
    @keyframes fadeIn{
      0%,2%{opacity:0}
      9%,84%{opacity:1}
      92%,100%{opacity:0}
    }
    ${extraCss}
    @media(prefers-reduced-motion:reduce){
      *{animation:none !important;transition:none !important}
      .pop,.flip,.drop,.fade,.draw,.name-lit{opacity:1 !important;transform:none !important;stroke-dashoffset:0 !important}
      .noise-sq,.sheen-sq{opacity:0 !important}
    }
  `.replace(/\s+/g, ' ').trim();

  const headerIndicator = title
    ? `<rect x="28" y="26" width="10" height="10" rx="2" fill="${t.squares[3]}"/>`
    : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title || 'Profile card')}">`,
    `<style>${baseCss}</style>`,
    `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="12" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>`,
    headerIndicator,
    headerText,
    badgeSvg,
    body,
    `</svg>`,
  ].join('');
}

// ---------------------------------------------------------------------------
// 5x7 Pixel Font Bitmap (used in Header card)
// ---------------------------------------------------------------------------
const PIXEL_FONT_5X7 = {
  A: ['..#..', '.#.#.', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#..##', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  J: ['..###', '...#.', '...#.', '...#.', '#..#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#...#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  a: ['.....', '.....', '.###.', '....#', '.####', '#...#', '.####'],
  b: ['#....', '#....', '####.', '#...#', '#...#', '#...#', '####.'],
  c: ['.....', '.....', '.####', '#....', '#....', '#....', '.####'],
  d: ['....#', '....#', '.####', '#...#', '#...#', '#...#', '.####'],
  e: ['.....', '.....', '.###.', '#...#', '#####', '#....', '.####'],
  f: ['..##.', '.#...', '####.', '.#...', '.#...', '.#...', '.#...'],
  g: ['.....', '.###.', '#...#', '#...#', '.####', '....#', '.###.'],
  h: ['#....', '#....', '####.', '#...#', '#...#', '#...#', '#...#'],
  i: ['..#..', '.....', '.##..', '..#..', '..#..', '..#..', '.###.'],
  j: ['...#.', '.....', '..##.', '...#.', '...#.', '#..#.', '.##..'],
  k: ['#....', '#....', '#..#.', '#.#..', '##...', '#.#..', '#..#.'],
  l: ['.##..', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  m: ['.....', '.....', '##.#.', '#.#.#', '#.#.#', '#...#', '#...#'],
  n: ['.....', '.....', '#.###', '##..#', '#...#', '#...#', '#...#'],
  o: ['.....', '.....', '.###.', '#...#', '#...#', '#...#', '.###.'],
  p: ['.....', '####.', '#...#', '#...#', '####.', '#....', '#....'],
  q: ['.....', '.####', '#...#', '#...#', '.####', '....#', '....#'],
  r: ['.....', '.....', '#.##.', '##..#', '#....', '#....', '#....'],
  s: ['.....', '.....', '.####', '#....', '.###.', '....#', '####.'],
  t: ['.#...', '.#...', '####.', '.#...', '.#...', '.#...', '..##.'],
  u: ['.....', '.....', '#...#', '#...#', '#...#', '#..##', '.##.#'],
  v: ['.....', '.....', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  w: ['.....', '.....', '#...#', '#...#', '#.#.#', '##.##', '#...#'],
  x: ['.....', '.....', '#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
  y: ['.....', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  z: ['.....', '.....', '#####', '...#.', '..#..', '.#...', '#####'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

function renderPixelNameGrid(name) {
  const glyphs = [...name].map((ch) => PIXEL_FONT_5X7[ch] || PIXEL_FONT_5X7[ch.toUpperCase()] || PIXEL_FONT_5X7[' ']);
  const textCols = glyphs.length * 6 - 1;
  const padX = 1;
  const padY = 2;
  const cols = textCols + padX * 2;
  const rows = 7 + padY * 2;
  const lit = Array.from({ length: rows }, () => new Uint8Array(cols));

  glyphs.forEach((glyph, gIdx) => {
    const startCol = padX + gIdx * 6;
    const ch = name[gIdx];
    // Lowercase descenders drop 1 row below baseline so x-height stays aligned
    const rowOffset = ch === 'g' || ch === 'j' || ch === 'p' || ch === 'q' || ch === 'y' ? 1 : 0;
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (glyph[r][c] === '#') {
          const targetRow = padY + r + rowOffset;
          if (targetRow < rows) lit[targetRow][startCol + c] = 1;
        }
      }
    }
  });
  return { cols, rows, lit };
}

// ---------------------------------------------------------------------------
// 40x40 Portrait Matrix (7 shades of accent, plain background as empty)
// ---------------------------------------------------------------------------
async function buildPortraitMatrix() {
  const photoPath = path.resolve(root, config.profile.photo || './profile/avatar.png');
  const img = sharp(photoPath);
  const meta = await img.metadata();
  const crop = config.profile.crop || {
    left: 0,
    top: 0,
    width: Math.min(meta.width, meta.height),
    height: Math.min(meta.width, meta.height),
  };

  const { data } = await img
    .extract({
      left: Math.max(0, Math.min(meta.width - 1, crop.left)),
      top: Math.max(0, Math.min(meta.height - 1, crop.top)),
      width: Math.min(crop.width, meta.width - crop.left),
      height: Math.min(crop.height, meta.height - crop.top),
    })
    .resize(40, 40, { fit: 'cover' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const lum = new Float32Array(1600);
  const sat = new Float32Array(1600);
  const alpha = new Uint8Array(1600);

  for (let i = 0; i < 1600; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const a = data[i * 4 + 3];
    alpha[i] = a;
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    sat[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }

  // Flood-fill plain bright background from top and upper-side edges
  const bg = new Uint8Array(1600);
  const queue = [];
  const tryPush = (idx) => {
    if (bg[idx]) return;
    if (alpha[idx] < 40 || (lum[idx] > 202 && sat[idx] < 44)) {
      bg[idx] = 1;
      queue.push(idx);
    }
  };
  for (let x = 0; x < 40; x++) tryPush(x);
  for (let y = 0; y < 35; y++) {
    tryPush(y * 40);
    tryPush(y * 40 + 39);
  }
  while (queue.length > 0) {
    const idx = queue.shift();
    const x = idx % 40;
    const y = Math.floor(idx / 40);
    if (x > 0) tryPush(idx - 1);
    if (x < 39) tryPush(idx + 1);
    if (y > 0) tryPush(idx - 40);
    if (y < 39) tryPush(idx + 40);
  }

  // Clean up tiny isolated wall specks surrounded by background
  const visited = new Uint8Array(1600);
  for (let i = 0; i < 1600; i++) {
    if (bg[i] || visited[i]) continue;
    const comp = [];
    const stack = [i];
    visited[i] = 1;
    while (stack.length > 0) {
      const cur = stack.pop();
      comp.push(cur);
      const x = cur % 40;
      const y = Math.floor(cur / 40);
      const nbrs = [];
      if (x > 0) nbrs.push(cur - 1);
      if (x < 39) nbrs.push(cur + 1);
      if (y > 0) nbrs.push(cur - 40);
      if (y < 39) nbrs.push(cur + 40);
      for (const n of nbrs) {
        if (!bg[n] && !visited[n]) {
          visited[n] = 1;
          stack.push(n);
        }
      }
    }
    if (comp.length < 12) {
      for (const idx of comp) bg[idx] = 1;
    }
  }

  const fgLums = [];
  for (let i = 0; i < 1600; i++) {
    if (!bg[i]) fgLums.push(lum[i]);
  }
  fgLums.sort((a, b) => a - b);
  const lo = fgLums[Math.floor(fgLums.length * 0.04)] ?? 0;
  const hi = fgLums[Math.floor(fgLums.length * 0.96)] ?? 255;
  const span = Math.max(1, hi - lo);

  // Returns -1 for empty background, or 0..6 (0 = darkest hair/eyes, 6 = brightest skin)
  const shades = new Int8Array(1600);
  for (let i = 0; i < 1600; i++) {
    if (bg[i]) {
      shades[i] = -1;
    } else {
      const norm = Math.max(0, Math.min(0.9999, (lum[i] - lo) / span));
      shades[i] = Math.floor(norm * 7);
    }
  }
  return shades;
}

const portraitShades = await buildPortraitMatrix();

// ---------------------------------------------------------------------------
// Stack Icons (simple-icons + simple line icon fallbacks)
// ---------------------------------------------------------------------------
const ICON_SLUGS = {
  'C++': 'siCplusplus',
  Rust: 'siRust',
  JavaScript: 'siJavascript',
  TypeScript: 'siTypescript',
  Python: 'siPython',
  HTML5: 'siHtml5',
  CSS3: 'siCss',
  React: 'siReact',
  'Next.js': 'siNextdotjs',
  'Node.js': 'siNodedotjs',
  'Tailwind CSS': 'siTailwindcss',
  Vite: 'siVite',
  Tauri: 'siTauri',
  'Discord.js': 'siDiscord',
  Firebase: 'siFirebase',
  Git: 'siGit',
  GitHub: 'siGithub',
  Figma: 'siFigma',
  Vercel: 'siVercel',
  Cloudflare: 'siCloudflare',
  Instagram: 'siInstagram',
  TikTok: 'siTiktok',
  Facebook: 'siFacebook',
};

const CUSTOM_LINE_ICONS = {
  'VS Code':
    '<path d="M16.5 3.5L7.8 11.4 4.2 8.7 2.5 9.8v4.4l1.7 1.1 3.6-2.7 8.7 7.9 5-2.3V5.8l-5-2.3zm0 4.3v8.4L11.2 12l5.3-4.2z" fill="none" stroke="CURRENT" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/>',
  'Visual Studio':
    '<path d="M3 8.5L7.5 12 3 15.5V8.5zm6.5 3.5L17 4.5l4 2v11l-4 2L9.5 12zm7.5-3.8L12.8 12l4.2 3.8V8.2z" fill="none" stroke="CURRENT" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/>',
};

function isVeryDarkHex(hex) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 45;
}

function renderBrandIcon(name, x, y, size, theme) {
  const t = THEMES[theme];
  const slug = ICON_SLUGS[name];
  const icon = slug ? simpleIcons[slug] : null;
  if (icon) {
    let fill = `#${icon.hex}`;
    if (theme === 'dark' && isVeryDarkHex(icon.hex)) {
      fill = t.text;
    }
    return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="${icon.path}" fill="${fill}"/></svg>`;
  }
  const linePath = CUSTOM_LINE_ICONS[name];
  if (linePath) {
    const stroke = theme === 'dark' ? '#FF5A5E' : '#E1141A';
    return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${linePath.replace(/CURRENT/g, stroke)}</svg>`;
  }
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="${t.squares[3]}" stroke-width="1.8"/><path d="M8 9h8M8 12h6M8 15h4" stroke="${t.squares[3]}" stroke-width="1.8" stroke-linecap="round"/></svg>`;
}

// ---------------------------------------------------------------------------
// Load GitHub Data (real or deterministic sample data)
// ---------------------------------------------------------------------------
function buildSampleCalendar() {
  const rng = seededRand(20261221);
  const end = new Date(Date.UTC(2026, 11, 20));
  const start = new Date(end);
  start.setUTCDate(end.getUTCDate() - 52 * 7 - end.getUTCDay());
  const weeks = [];
  const cursor = new Date(start);
  let total = 0;

  for (let w = 0; w < 53; w++) {
    const contributionDays = [];
    for (let d = 0; d < 7; d++) {
      if (cursor > end) break;
      const dateStr = cursor.toISOString().slice(0, 10);
      let count = 0;
      // Inject a clean 21-day sample streak around weeks 34-36 and an active 7-day current streak at end
      if (w >= 34 && w <= 36) {
        count = 3 + Math.floor(rng() * 7);
      } else if (w === 52 || (w === 51 && d >= 5)) {
        count = 2 + Math.floor(rng() * 5);
      } else {
        const roll = rng();
        if (roll > 0.72) count = 5 + Math.floor(rng() * 6);
        else if (roll > 0.45) count = 2 + Math.floor(rng() * 3);
        else if (roll > 0.30) count = 1;
      }
      total += count;
      contributionDays.push({ date: dateStr, contributionCount: count, weekday: d });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    if (contributionDays.length > 0) weeks.push({ contributionDays });
  }
  return { totalContributions: total, weeks };
}

async function loadGithubData() {
  let raw = null;
  try {
    const content = await fs.readFile(dataPath, 'utf8');
    raw = JSON.parse(content);
  } catch {
    raw = null;
  }

  if (raw && raw.sample === false && raw.calendar?.weeks?.length) {
    return {
      sample: false,
      commits: raw.commits ?? 0,
      pullRequests: raw.pullRequests ?? 0,
      issues: raw.issues ?? 0,
      stars: raw.stars ?? 0,
      repos: raw.repos ?? 0,
      followers: raw.followers ?? 0,
      languages: raw.languages || [],
      repoLanguages: raw.repoLanguages || {},
      calendar: raw.calendar,
    };
  }

  return {
    sample: true,
    commits: 428,
    pullRequests: 19,
    issues: 14,
    stars: 36,
    repos: 18,
    followers: 24,
    languages: [
      { name: 'C++', size: 38000 },
      { name: 'TypeScript', size: 24000 },
      { name: 'Rust', size: 17000 },
      { name: 'JavaScript', size: 12000 },
      { name: 'Python', size: 9000 },
    ],
    repoLanguages: {},
    calendar: buildSampleCalendar(),
  };
}

const ghData = await loadGithubData();

// ---------------------------------------------------------------------------
// Card 1: Header (1280 x 420)
// ---------------------------------------------------------------------------
async function renderHeader(theme) {
  const t = THEMES[theme];
  const col = createTextCollector();
  let body = '';

  // Left: 40x40 rounded-square portrait in 7 shades of accent, flipped between light/dark
  const pX = 38;
  const pY = 58;
  const pPitch = 8;
  const pSize = 6.5;

  for (let i = 0; i < 1600; i++) {
    const cx = i % 40;
    const cy = Math.floor(i / 40);
    const x = (pX + cx * pPitch).toFixed(1);
    const y = (pY + cy * pPitch).toFixed(1);
    const shadeIdx = portraitShades[i];
    const fill = shadeIdx < 0 ? t.squares[0] : t.portrait[shadeIdx];
    const delay = ((cx + cy) * 0.015).toFixed(3);
    body += `<rect class="pop" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${pSize}" height="${pSize}" rx="1.6" fill="${fill}"/>`;
  }

  // Right: 5x7 pixel font name on a grid of squares
  const { cols, rows, lit } = renderPixelNameGrid(config.profile.name);
  const gX = 398;
  const gY = 66;
  const gPitch = 12.2;
  const gSize = 9.8;
  const rng = seededRand(90125);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (gX + c * gPitch).toFixed(1);
      const y = (gY + r * gPitch).toFixed(1);
      const isLit = lit[r][c] === 1;
      const noiseRoll = rng();
      const noiseShade = noiseRoll > 0.85 ? t.squares[3] : noiseRoll > 0.62 ? t.squares[2] : noiseRoll > 0.36 ? t.squares[1] : null;
      const baseDelay = ((c * 0.012) + (r * 0.015)).toFixed(3);

      // Quiet grid square underneath
      body += `<rect class="pop" style="animation-delay:${baseDelay}s" x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="2" fill="${t.squares[0]}"/>`;

      // Initial random contribution graph noise (visible at start, fades as name lights up)
      if (noiseShade) {
        const noiseDelay = (c * 0.008).toFixed(3);
        body += `<rect class="noise-sq" style="animation-delay:${noiseDelay}s" x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="2" fill="${noiseShade}"/>`;
      }

      if (isLit) {
        const litDelay = (0.75 + c * 0.02).toFixed(3);
        const sheenDelay = (1.15 + c * 0.018).toFixed(3);
        const litColor = theme === 'dark' ? t.squares[4] : t.squares[3];
        const sheenColor = theme === 'dark' ? '#FFE8E6' : '#FFFFFF';
        body += `<rect class="name-lit" style="animation-delay:${litDelay}s" x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="2" fill="${litColor}"/>`;
        body += `<rect class="sheen-sq" style="animation-delay:${sheenDelay}s" x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="2" fill="${sheenColor}"/>`;
      }
    }
  }

  // Role and location underneath the pixel grid
  const infoX = 400;
  body += `<g class="fade" style="animation-delay:0.8s">`;
  body += col.text(config.profile.role, infoX, 246, 22, t.text, { weight: 700 });
  // Small pixel location marker
  body += `<rect x="${infoX}" y="274" width="10" height="10" rx="2" fill="${t.squares[3]}"/>`;
  body += `<rect x="${infoX + 3}" y="277" width="4" height="4" rx="1" fill="${t.card}"/>`;
  body += col.text(config.profile.location, infoX + 18, 284, 15, t.secondary, { weight: 400 });
  body += col.text(`${config.profile.fullName} · @${config.profile.username}`, infoX, 322, 13, t.secondary);

  // Subtle decorative pixel divider & tagline
  for (let i = 0; i < 24; i++) {
    const shade = t.squares[Math.min(4, Math.floor(i / 6) + 1)];
    body += `<rect class="pop" style="animation-delay:${(1.1 + i * 0.025).toFixed(3)}s" x="${infoX + i * 14}" y="352" width="10" height="10" rx="2" fill="${shade}"/>`;
  }
  body += col.text('PIXEL BY PIXEL / COMMIT BY COMMIT', infoX + 350, 361, 12, t.squares[3], { weight: 700, letterSpacing: '0.8' });
  body += `</g>`;

  const extraCss = `
    .noise-sq{opacity:0;animation:noisePhase ${LOOP_SECONDS}s ease-in-out infinite backwards}
    .name-lit{opacity:1;animation:nameReveal ${LOOP_SECONDS}s cubic-bezier(0.22,1,0.36,1) infinite backwards}
    .sheen-sq{opacity:0;animation:lightSweep ${LOOP_SECONDS}s ease-in-out infinite backwards}
    @keyframes noisePhase{
      0%{opacity:0}
      3%,12%{opacity:0.95}
      22%,100%{opacity:0}
    }
    @keyframes nameReveal{
      0%,4%{opacity:0;transform:scale(0.5)}
      11%,84%{opacity:1;transform:scale(1)}
      92%,100%{opacity:0;transform:scale(0.5)}
    }
    @keyframes lightSweep{
      0%,4%{opacity:0}
      9%{opacity:0.85}
      16%,100%{opacity:0}
    }
  `;

  return wrapSvg({
    w: 1280,
    h: 420,
    theme,
    title: '01 / PROFILE',
    body,
    collector: col,
    extraCss,
  });
}

// ---------------------------------------------------------------------------
// Card 2: About — git log --graph (1280 x 430)
// ---------------------------------------------------------------------------
async function renderAbout(theme) {
  const t = THEMES[theme];
  const col = createTextCollector();
  let body = '';

  const commits = config.about;
  const trunkX = 62;
  const firstY = 92;
  const rowStep = 108;
  const lastY = firstY + (commits.length - 1) * rowStep + 22;
  const lineLen = lastY - (firstY - 12);

  // Branch line draws down as commits appear
  body += `<path class="draw" d="M ${trunkX} ${firstY - 12} L ${trunkX} ${lastY}" stroke="${t.squares[3]}" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="${lineLen}" stroke-dashoffset="0"/>`;

  commits.forEach((c, idx) => {
    const y = firstY + idx * rowStep;
    const hash = shortHash(`${c.year}|${c.chapter}|${c.title}|${c.description}|${c.takeaway}`);
    const delay = (0.25 + idx * 0.45).toFixed(2);
    const isNewest = idx === 0;

    // Connector tick and commit square node
    body += `<path class="pop" style="animation-delay:${delay}s" d="M ${trunkX} ${y} H ${trunkX + 22}" stroke="${t.squares[2]}" stroke-width="2.5"/>`;
    body += `<rect class="pop" style="animation-delay:${delay}s" x="${trunkX - 9}" y="${y - 9}" width="18" height="18" rx="4" fill="${isNewest ? t.squares[4] : t.squares[3]}" stroke="${t.card}" stroke-width="2"/>`;

    body += `<g class="fade" style="animation-delay:${(Number(delay) + 0.1).toFixed(2)}s">`;

    // Commit header line: hash, date/chapter, and (HEAD -> main) on newest only
    let curX = 96;
    body += col.text(hash, curX, y + 4, 13, t.squares[3], { weight: 700 });
    curX += 68;
    body += col.text(`${c.year} · ${c.chapter}`, curX, y + 4, 13, t.secondary, { weight: 700 });
    curX += 140;
    if (isNewest) {
      body += `<rect x="${curX}" y="${y - 11}" width="108" height="20" rx="4" fill="${t.squares[0]}" stroke="${t.squares[3]}"/>`;
      body += col.text('(HEAD -> main)', curX + 8, y + 3, 11, t.squares[3], { weight: 700 });
    }

    // Commit title & description
    body += col.text(c.title, 96, y + 29, 16, t.text, { weight: 700 });
    body += col.text(c.description, 96, y + 51, 12.5, t.secondary);

    // Takeaway + technology pills on the right
    const takeawayLabel = `Điều mình học được: ${c.takeaway}`;
    body += col.text(takeawayLabel, 96, y + 73, 11.5, t.squares[theme === 'dark' ? 4 : 4]);

    let tagX = 1236;
    for (let ti = c.technologies.length - 1; ti >= 0; ti--) {
      const tag = c.technologies[ti];
      const tagW = tag.length * 6.8 + 18;
      tagX -= tagW;
      body += `<rect x="${tagX}" y="${y - 10}" width="${tagW}" height="22" rx="4" fill="${t.squares[0]}" stroke="${t.border}"/>`;
      body += col.text(tag, tagX + 9, y + 5, 11, t.text, { weight: 700 });
      tagX -= 8;
    }

    body += `</g>`;
  });

  const extraCss = `
    .draw{animation:drawLine ${LOOP_SECONDS}s ease-out infinite backwards}
    @keyframes drawLine{
      0%,2%{stroke-dashoffset:${lineLen}}
      18%,84%{stroke-dashoffset:0}
      92%,100%{stroke-dashoffset:${lineLen}}
    }
  `;

  return wrapSvg({
    w: 1280,
    h: 430,
    theme,
    title: '02 / GIT LOG --GRAPH',
    body,
    collector: col,
    extraCss,
  });
}

// ---------------------------------------------------------------------------
// Card 3: Stack — 8 square tiles per row, flipping in one by one (1280 x 500)
// ---------------------------------------------------------------------------
async function renderStack(theme) {
  const t = THEMES[theme];
  const col = createTextCollector();
  let body = '';

  const categoryShort = {
    'Programming Languages': 'LANG',
    'Frameworks & Libraries': 'LIB',
    Tools: 'TOOL',
  };

  const items = Object.entries(config.stack).flatMap(([group, list]) =>
    list.map((name) => ({ group: categoryShort[group] || group.toUpperCase(), name }))
  );

  const cols = 8;
  const tileSize = 132;
  const gapX = 20;
  const gapY = 18;
  const startX = 42;
  const startY = 66;

  items.forEach((item, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    const x = startX + c * (tileSize + gapX);
    const y = startY + r * (tileSize + gapY);
    const delay = (0.1 + idx * 0.055).toFixed(3);

    body += `<g class="flip" style="animation-delay:${delay}s">`;
    body += `<rect x="${x}" y="${y}" width="${tileSize}" height="${tileSize}" rx="10" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1.2"/>`;
    // Category badge dot + label
    body += `<rect x="${x + 10}" y="${y + 10}" width="6" height="6" rx="1.5" fill="${t.squares[3]}"/>`;
    body += col.text(item.group, x + 21, y + 16, 8.5, t.secondary, { weight: 700, letterSpacing: '0.6' });
    // Brand logo centered
    body += renderBrandIcon(item.name, x + (tileSize - 38) / 2, y + 34, 38, theme);
    // Tech name centered near bottom
    body += col.text(item.name, x + tileSize / 2, y + 106, item.name.length > 11 ? 10.5 : 12, t.text, {
      weight: 700,
      anchor: 'middle',
    });
    body += `</g>`;
  });

  const rows = Math.ceil(items.length / cols);
  const height = startY + rows * tileSize + (rows - 1) * gapY + 32;

  return wrapSvg({
    w: 1280,
    h: height,
    theme,
    title: '03 / TECH STACK',
    body,
    collector: col,
  });
}

// ---------------------------------------------------------------------------
// Card 4: Stats — Half width (630 x 340), stacked blocks dropping in (log scale)
// ---------------------------------------------------------------------------
async function renderStats(theme) {
  const t = THEMES[theme];
  const col = createTextCollector();
  let body = '';

  const metrics = [
    { label: 'Commits', value: ghData.commits },
    { label: 'PRs', value: ghData.pullRequests },
    { label: 'Issues', value: ghData.issues },
    { label: 'Stars', value: ghData.stars },
    { label: 'Repos', value: ghData.repos },
  ];

  const maxBlocks = 11;
  const blockW = 74;
  const blockH = 12;
  const blockGap = 4;
  const baseY = 278;
  const startX = 48;
  const colStep = 114;

  metrics.forEach((m, colIdx) => {
    const x = startX + colIdx * colStep;
    const count = m.value > 0
      ? Math.max(1, Math.min(maxBlocks, Math.round(1 + Math.log10(m.value + 1) * 3.1)))
      : 0;

    // Empty tower track (subtle square slots)
    for (let b = 0; b < maxBlocks; b++) {
      const y = baseY - (b + 1) * (blockH + blockGap);
      body += `<rect x="${x}" y="${y}" width="${blockW}" height="${blockH}" rx="2.5" fill="${t.squares[0]}" opacity="0.45"/>`;
    }

    // Active stacked blocks dropping in bottom-to-top
    for (let b = 0; b < count; b++) {
      const y = baseY - (b + 1) * (blockH + blockGap);
      const shadeIdx = Math.min(4, 1 + Math.floor((b / maxBlocks) * 3.8));
      const delay = (0.15 + colIdx * 0.14 + b * 0.045).toFixed(3);
      body += `<rect class="drop" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${blockW}" height="${blockH}" rx="2.5" fill="${t.squares[shadeIdx]}"/>`;
    }

    // Number on top of the tower
    const topY = baseY - Math.max(1, count) * (blockH + blockGap) - 10;
    const numDelay = (0.2 + colIdx * 0.14 + count * 0.045).toFixed(3);
    body += col.text(String(m.value), x + blockW / 2, topY, 17, t.text, {
      weight: 700,
      anchor: 'middle',
      cls: 'fade',
      style: `animation-delay:${numDelay}s`,
    });

    // Metric label underneath
    body += col.text(m.label, x + blockW / 2, 304, 12, t.secondary, {
      weight: 700,
      anchor: 'middle',
    });
  });

  return wrapSvg({
    w: 630,
    h: 340,
    theme,
    title: '04 / GITHUB STATS',
    body,
    collector: col,
    badge: ghData.sample ? 'Sample data' : '',
  });
}

// ---------------------------------------------------------------------------
// Card 5: Languages — Half width (630 x 340), 10x10 grid (1% each) + legend
// ---------------------------------------------------------------------------
function allocate100Squares(languages) {
  if (!languages.length) {
    return [{ name: 'No data', percent: 100, shadeIdx: 0 }];
  }
  const top = languages.slice(0, 4);
  const restSize = languages.slice(4).reduce((s, l) => s + l.size, 0);
  const buckets = restSize > 0 ? [...top, { name: 'Other', size: restSize }] : top;
  const total = buckets.reduce((s, b) => s + b.size, 0) || 1;

  const raw = buckets.map((b, idx) => {
    const exact = (b.size / total) * 100;
    return {
      name: b.name,
      floor: Math.floor(exact),
      rem: exact - Math.floor(exact),
      shadeIdx: Math.max(0, 4 - idx),
    };
  });

  let used = raw.reduce((s, r) => s + r.floor, 0);
  const byRem = [...raw].sort((a, b) => b.rem - a.rem);
  for (let i = 0; used < 100 && i < byRem.length; i++) {
    byRem[i].floor += 1;
    used += 1;
  }

  return raw
    .filter((r) => r.floor > 0)
    .map((r) => ({ name: r.name, percent: r.floor, shadeIdx: r.shadeIdx }));
}

async function renderLanguages(theme) {
  const t = THEMES[theme];
  const col = createTextCollector();
  let body = '';

  const langShares = allocate100Squares(ghData.languages);
  const gridCells = [];
  for (const l of langShares) {
    for (let k = 0; k < l.percent; k++) gridCells.push(l.shadeIdx);
  }
  while (gridCells.length < 100) gridCells.push(0);

  const gX = 36;
  const gY = 74;
  const sqSize = 19;
  const pitch = 23;

  // 10x10 grid where each square is 1%, filling in square by square
  for (let i = 0; i < 100; i++) {
    const cx = i % 10;
    const cy = Math.floor(i / 10);
    const x = gX + cx * pitch;
    const y = gY + cy * pitch;
    const delay = (0.12 + i * 0.016).toFixed(3);
    body += `<rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="3" fill="${t.squares[0]}" opacity="0.5"/>`;
    body += `<rect class="pop" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="3" fill="${t.squares[gridCells[i]]}"/>`;
  }

  // Right-side legend
  const legX = 294;
  let legY = 92;
  langShares.forEach((l, idx) => {
    const delay = (0.25 + idx * 0.18).toFixed(3);
    body += `<g class="fade" style="animation-delay:${delay}s">`;
    body += `<rect x="${legX}" y="${legY - 12}" width="16" height="16" rx="3" fill="${t.squares[l.shadeIdx]}" stroke="${t.border}"/>`;
    body += col.text(l.name, legX + 26, legY + 1, 14, t.text, { weight: 700 });
    body += col.text(`${l.percent}%`, 594, legY + 1, 14, t.squares[theme === 'dark' ? 4 : 3], {
      weight: 700,
      anchor: 'end',
    });
    // Mini 10-block bar underneath each legend row
    const barBlocks = Math.max(1, Math.round(l.percent / 10));
    for (let b = 0; b < 10; b++) {
      body += `<rect x="${legX + 26 + b * 14}" y="${legY + 10}" width="10" height="6" rx="1.5" fill="${b < barBlocks ? t.squares[l.shadeIdx] : t.squares[0]}"/>`;
    }
    body += `</g>`;
    legY += 44;
  });

  return wrapSvg({
    w: 630,
    h: 340,
    theme,
    title: '05 / LANGUAGES',
    body,
    collector: col,
    badge: ghData.sample ? 'Sample data' : '',
  });
}

// ---------------------------------------------------------------------------
// Card 6: Streak — Full year graph + longest streak animation + stats beside it
// ---------------------------------------------------------------------------
function computeStreaks(weeks) {
  const days = [];
  weeks.forEach((w, wIdx) => {
    (w.contributionDays || []).forEach((d) => {
      days.push({
        date: d.date,
        count: d.contributionCount || 0,
        weekday: d.weekday ?? 0,
        weekIdx: wIdx,
      });
    });
  });

  let longest = { len: 0, start: null, end: null, indices: new Set() };
  let curLen = 0;
  let curStartIdx = 0;

  for (let i = 0; i < days.length; i++) {
    if (days[i].count > 0) {
      if (curLen === 0) curStartIdx = i;
      curLen++;
      if (curLen > longest.len) {
        const set = new Set();
        for (let k = curStartIdx; k <= i; k++) set.add(k);
        longest = {
          len: curLen,
          start: days[curStartIdx].date,
          end: days[i].date,
          indices: set,
        };
      }
    } else {
      curLen = 0;
    }
  }

  // Current streak (from last day backwards; allow today=0 if yesterday > 0)
  let endIdx = days.length - 1;
  if (endIdx >= 0 && days[endIdx].count === 0 && endIdx - 1 >= 0 && days[endIdx - 1].count > 0) {
    endIdx -= 1;
  }
  let currentLen = 0;
  let currentStartIdx = endIdx;
  for (let i = endIdx; i >= 0; i--) {
    if (days[i].count > 0) {
      currentLen++;
      currentStartIdx = i;
    } else {
      break;
    }
  }

  const current =
    currentLen > 0
      ? { len: currentLen, start: days[currentStartIdx].date, end: days[endIdx].date }
      : { len: 0, start: days[days.length - 1]?.date || '—', end: days[days.length - 1]?.date || '—' };

  return {
    days,
    total: days.reduce((s, d) => s + d.count, 0),
    longest,
    current,
    firstDate: days[0]?.date || '—',
    lastDate: days[days.length - 1]?.date || '—',
  };
}

function formatDateShort(iso) {
  if (!iso || iso === '—') return '—';
  const [y, m, d] = iso.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[Number(m) - 1]} ${Number(d)}, ${y}`;
}

async function renderStreak(theme) {
  const t = THEMES[theme];
  const col = createTextCollector();
  let body = '';

  const weeks = ghData.calendar.weeks || [];
  const stats = computeStreaks(weeks);
  const maxDayCount = Math.max(1, ...stats.days.map((d) => d.count));

  const gX = 36;
  const gY = 104;
  const sqSize = 12;
  const pitch = 15;

  // Month labels along top of graph
  let lastMonth = '';
  weeks.forEach((w, wIdx) => {
    const firstDay = w.contributionDays?.[0];
    if (!firstDay) return;
    const m = firstDay.date.slice(0, 7);
    if (m !== lastMonth) {
      lastMonth = m;
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const label = monthNames[Number(firstDay.date.slice(5, 7)) - 1];
      if (wIdx < 50) {
        body += col.text(label, gX + wIdx * pitch, gY - 12, 10, t.secondary, { weight: 700 });
      }
    }
  });

  // Full year graph squares + longest streak highlight one day at a time
  let streakStep = 0;
  stats.days.forEach((d, idx) => {
    const x = gX + d.weekIdx * pitch;
    const y = gY + d.weekday * pitch;
    let level = 0;
    if (d.count > 0) {
      const ratio = d.count / maxDayCount;
      level = ratio > 0.72 ? 3 : ratio > 0.42 ? 2 : 1;
    }
    const baseDelay = (0.06 + d.weekIdx * 0.015 + d.weekday * 0.008).toFixed(3);
    body += `<rect class="pop" style="animation-delay:${baseDelay}s" x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="2.5" fill="${t.squares[level]}"/>`;

    if (stats.longest.indices.has(idx)) {
      const streakDelay = (1.1 + streakStep * 0.055).toFixed(3);
      streakStep += 1;
      const highlightColor = theme === 'dark' ? t.squares[4] : t.squares[4];
      const ringColor = theme === 'dark' ? '#FFD2D0' : '#1E0B0C';
      body += `<rect class="streak-sq" style="animation-delay:${streakDelay}s" x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="2.5" fill="${highlightColor}" stroke="${ringColor}" stroke-width="1.2"/>`;
    }
  });

  // Legend below graph
  const legY = 236;
  body += col.text('Less', gX, legY + 10, 10, t.secondary);
  for (let i = 0; i < 5; i++) {
    body += `<rect x="${gX + 34 + i * 16}" y="${legY}" width="12" height="12" rx="2.5" fill="${t.squares[i]}"/>`;
  }
  body += col.text('More', gX + 120, legY + 10, 10, t.secondary);
  body += `<rect x="${gX + 188}" y="${legY}" width="12" height="12" rx="2.5" fill="${t.squares[4]}" stroke="${theme === 'dark' ? '#FFD2D0' : '#1E0B0C'}" stroke-width="1.2"/>`;
  body += col.text('Longest streak highlight', gX + 208, legY + 10, 10, t.text, { weight: 700 });

  // Right column beside graph: Total contributions, Current streak, Longest streak with dates
  const statPanels = [
    {
      title: 'TOTAL CONTRIBUTIONS',
      value: String(ghData.calendar.totalContributions ?? stats.total),
      dates: `${formatDateShort(stats.firstDate)} – ${formatDateShort(stats.lastDate)}`,
      shade: t.squares[3],
    },
    {
      title: 'CURRENT STREAK',
      value: `${stats.current.len} days`,
      dates: `${formatDateShort(stats.current.start)} – ${formatDateShort(stats.current.end)}`,
      shade: t.squares[2],
    },
    {
      title: 'LONGEST STREAK',
      value: `${stats.longest.len} days`,
      dates: `${formatDateShort(stats.longest.start)} – ${formatDateShort(stats.longest.end)}`,
      shade: t.squares[4],
    },
  ];

  const boxX = 866;
  const boxW = 378;
  const boxH = 74;
  statPanels.forEach((p, idx) => {
    const by = 74 + idx * 86;
    const delay = (0.35 + idx * 0.22).toFixed(2);
    body += `<g class="fade" style="animation-delay:${delay}s">`;
    body += `<rect x="${boxX}" y="${by}" width="${boxW}" height="${boxH}" rx="8" fill="${t.squares[0]}" stroke="${t.border}"/>`;
    body += `<rect x="${boxX + 14}" y="${by + 16}" width="8" height="42" rx="2" fill="${p.shade}"/>`;
    body += col.text(p.title, boxX + 34, by + 26, 10.5, t.secondary, { weight: 700, letterSpacing: '0.8' });
    body += col.text(p.dates, boxX + 34, by + 54, 11, t.secondary);
    body += col.text(p.value, boxX + boxW - 18, by + 44, 21, t.text, { weight: 700, anchor: 'end' });
    body += `</g>`;
  });

  const extraCss = `
    .streak-sq{opacity:1;animation:streakPop ${LOOP_SECONDS}s cubic-bezier(0.22,1,0.36,1) infinite backwards}
    @keyframes streakPop{
      0%,3%{opacity:0;transform:scale(0.3)}
      10%,84%{opacity:1;transform:scale(1)}
      92%,100%{opacity:0;transform:scale(0.3)}
    }
  `;

  return wrapSvg({
    w: 1280,
    h: 350,
    theme,
    title: '06 / CONTRIBUTION STREAK',
    body,
    collector: col,
    extraCss,
    badge: ghData.sample ? 'Sample data' : '',
  });
}

// ---------------------------------------------------------------------------
// Card 7: Projects — Small heading card (1280 x 86) + 4 Half-width cards (630 x 232)
// ---------------------------------------------------------------------------
async function renderProjectsHeading(theme) {
  const t = THEMES[theme];
  const col = createTextCollector();
  let body = '';

  body += col.text('Featured Repositories', 28, 66, 17, t.text, { weight: 700 });

  for (let i = 0; i < 16; i++) {
    const shade = t.squares[1 + (i % 4)];
    const delay = (0.05 + i * 0.04).toFixed(2);
    body += `<rect class="pop" style="animation-delay:${delay}s" x="${990 + i * 16}" y="36" width="12" height="12" rx="2.5" fill="${shade}"/>`;
  }

  return wrapSvg({
    w: 1280,
    h: 88,
    theme,
    title: '07 / PROJECTS',
    body,
    collector: col,
  });
}

const LANG_COLORS = {
  Rust: '#DEA584',
  'C++': '#F34B7D',
  TypeScript: '#3178C6',
  JavaScript: '#F1E05A',
  Python: '#3572A5',
  HTML: '#E34C26',
};

async function renderProjectCard(theme, project, idx) {
  const t = THEMES[theme];
  const col = createTextCollector();
  let body = '';

  const repoSlug = project.url.split('/').filter(Boolean).pop()?.toLowerCase() || '';
  const fetchedLang = ghData.repoLanguages?.[repoSlug];
  const langName = fetchedLang?.name || project.language || project.tags[0] || 'Code';
  const langColor = fetchedLang?.color || LANG_COLORS[langName] || t.squares[3];

  // Decorative 4x2 pixel badge top-right
  for (let i = 0; i < 8; i++) {
    const cx = i % 4;
    const cy = Math.floor(i / 4);
    const delay = (0.1 + i * 0.04).toFixed(2);
    body += `<rect class="pop" style="animation-delay:${delay}s" x="${548 + cx * 14}" y="${22 + cy * 14}" width="10" height="10" rx="2" fill="${t.squares[1 + ((i + idx) % 4)]}"/>`;
  }

  body += `<g class="fade" style="animation-delay:0.18s">`;
  // Repo name + language dot
  body += col.text(project.name, 28, 78, 20, t.text, { weight: 700 });
  body += `<rect x="28" y="96" width="10" height="10" rx="3" fill="${langColor}"/>`;
  body += col.text(langName, 44, 105, 12, t.secondary, { weight: 700 });

  // Wrapped Vietnamese description (max 2 lines)
  const descLines = wrapText(project.description, 60).slice(0, 2);
  descLines.forEach((line, lIdx) => {
    body += col.text(line, 28, 134 + lIdx * 20, 12.5, t.secondary);
  });

  // Tags as pixel pills along the bottom
  let tagX = 28;
  project.tags.forEach((tag, tIdx) => {
    const pillW = tag.length * 6.8 + 18;
    const delay = (0.28 + tIdx * 0.08).toFixed(2);
    body += `<rect class="pop" style="animation-delay:${delay}s" x="${tagX}" y="182" width="${pillW}" height="24" rx="5" fill="${t.squares[0]}" stroke="${t.border}"/>`;
    body += col.text(tag, tagX + 9, 198, 11, t.text, { weight: 700 });
    tagX += pillW + 10;
  });
  body += `</g>`;

  return wrapSvg({
    w: 630,
    h: 228,
    theme,
    title: `07.${idx + 1} / REPOSITORY`,
    body,
    collector: col,
  });
}

// ---------------------------------------------------------------------------
// Card 8: Links — Four small button cards with logos (300 x 88)
// ---------------------------------------------------------------------------
async function renderLinkButton(theme, link, idx) {
  const t = THEMES[theme];
  const col = createTextCollector();
  let body = '';

  const delay = (0.1 + idx * 0.08).toFixed(2);
  body += `<g class="pop" style="animation-delay:${delay}s">`;
  body += `<rect x="16" y="16" width="56" height="56" rx="10" fill="${t.squares[0]}" stroke="${t.border}"/>`;
  body += renderBrandIcon(link.name, 29, 29, 30, theme);
  body += col.text(link.name, 86, 40, 16, t.text, { weight: 700 });
  body += col.text(link.handle || '', 86, 60, 11.5, t.secondary);

  // Small pixel accent cluster on right
  for (let i = 0; i < 4; i++) {
    const rx = 256 + (i % 2) * 12;
    const ry = 32 + Math.floor(i / 2) * 12;
    body += `<rect x="${rx}" y="${ry}" width="8" height="8" rx="2" fill="${t.squares[1 + ((i + idx) % 4)]}"/>`;
  }
  body += `</g>`;

  return wrapSvg({
    w: 300,
    h: 88,
    theme,
    title: '',
    body,
    collector: col,
  });
}

// ---------------------------------------------------------------------------
// Card 9: Footer — "git push origin main", square bar filling up, "Everything up-to-date"
// ---------------------------------------------------------------------------
async function renderFooter(theme) {
  const t = THEMES[theme];
  const col = createTextCollector();
  let body = '';

  body += col.text('$ git push origin main', 36, 80, 16, t.text, { weight: 700 });
  body += `<rect class="pop" style="animation-delay:0.05s" x="260" y="65" width="10" height="17" rx="2" fill="${t.squares[3]}"/>`;

  const barCount = 52;
  const startX = 36;
  const barY = 106;
  const sq = 17;
  const pitch = 23.2;

  for (let i = 0; i < barCount; i++) {
    const x = (startX + i * pitch).toFixed(1);
    const shadeIdx = Math.min(4, 1 + Math.floor((i / barCount) * 4));
    const delay = (0.2 + i * 0.026).toFixed(3);
    body += `<rect x="${x}" y="${barY}" width="${sq}" height="${sq}" rx="3" fill="${t.squares[0]}" opacity="0.5"/>`;
    body += `<rect class="pop" style="animation-delay:${delay}s" x="${x}" y="${barY}" width="${sq}" height="${sq}" rx="3" fill="${t.squares[shadeIdx]}"/>`;
  }

  const doneDelay = (0.2 + barCount * 0.026 + 0.1).toFixed(2);
  body += `<g class="fade" style="animation-delay:${doneDelay}s">`;
  body += `<rect x="36" y="148" width="10" height="10" rx="2" fill="${t.squares[3]}"/>`;
  body += col.text('Everything up-to-date', 54, 158, 15, t.squares[theme === 'dark' ? 4 : 3], { weight: 700 });
  body += `</g>`;

  return wrapSvg({
    w: 1280,
    h: 196,
    theme,
    title: '09 / TERMINAL',
    body,
    collector: col,
  });
}

// ---------------------------------------------------------------------------
// Generate all light & dark SVGs + README.md
// ---------------------------------------------------------------------------
await fs.mkdir(cardsDir, { recursive: true });

// Clean stale SVGs (such as old socials-*.svg)
const existingFiles = await fs.readdir(cardsDir);
for (const f of existingFiles) {
  if (f.endsWith('.svg')) {
    await fs.unlink(path.join(cardsDir, f));
  }
}

const cardGenerators = {
  header: renderHeader,
  about: renderAbout,
  stack: renderStack,
  stats: renderStats,
  languages: renderLanguages,
  streak: renderStreak,
  projects: renderProjectsHeading,
  footer: renderFooter,
};

config.projects.forEach((p, idx) => {
  cardGenerators[`project-${idx + 1}`] = (th) => renderProjectCard(th, p, idx);
});

config.links.forEach((l, idx) => {
  cardGenerators[`link-${idx + 1}`] = (th) => renderLinkButton(th, l, idx);
});

let count = 0;
for (const theme of ['light', 'dark']) {
  for (const [name, fn] of Object.entries(cardGenerators)) {
    const svg = await fn(theme);
    await fs.writeFile(path.join(cardsDir, `${name}-${theme}.svg`), svg, 'utf8');
    count++;
  }
}

function pictureTag(name, alt, widthAttr) {
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="./profile/cards/${name}-dark.svg"><img alt="${esc(alt)}" src="./profile/cards/${name}-light.svg" width="${widthAttr}"></picture>`;
}

const readmeLines = [
  `<picture>`,
  `  <source media="(prefers-color-scheme: dark)" srcset="./profile/cards/header-dark.svg">`,
  `  <img alt="${esc(config.profile.name)} profile header" src="./profile/cards/header-light.svg" width="100%">`,
  `</picture>`,
  ``,
  `<picture>`,
  `  <source media="(prefers-color-scheme: dark)" srcset="./profile/cards/about-dark.svg">`,
  `  <img alt="About ${esc(config.profile.name)} git log" src="./profile/cards/about-light.svg" width="100%">`,
  `</picture>`,
  ``,
  `<picture>`,
  `  <source media="(prefers-color-scheme: dark)" srcset="./profile/cards/stack-dark.svg">`,
  `  <img alt="Tech stack" src="./profile/cards/stack-light.svg" width="100%">`,
  `</picture>`,
  ``,
  `<div align="center">`,
  `  ${pictureTag('stats', 'GitHub stats', '49%')} ${pictureTag('languages', 'Most used languages', '49%')}`,
  `</div>`,
  ``,
  `<picture>`,
  `  <source media="(prefers-color-scheme: dark)" srcset="./profile/cards/streak-dark.svg">`,
  `  <img alt="GitHub contribution streak" src="./profile/cards/streak-light.svg" width="100%">`,
  `</picture>`,
  ``,
  `<picture>`,
  `  <source media="(prefers-color-scheme: dark)" srcset="./profile/cards/projects-dark.svg">`,
  `  <img alt="Featured projects" src="./profile/cards/projects-light.svg" width="100%">`,
  `</picture>`,
  ``,
  `<div align="center">`,
  `  <a href="${esc(config.projects[0].url)}">${pictureTag('project-1', config.projects[0].name, '49%')}</a> <a href="${esc(config.projects[1].url)}">${pictureTag('project-2', config.projects[1].name, '49%')}</a>`,
  `</div>`,
  ``,
  `<div align="center">`,
  `  <a href="${esc(config.projects[2].url)}">${pictureTag('project-3', config.projects[2].name, '49%')}</a> <a href="${esc(config.projects[3].url)}">${pictureTag('project-4', config.projects[3].name, '49%')}</a>`,
  `</div>`,
  ``,
  `<div align="center">`,
  `  ${config.links.map((l, idx) => `<a href="${esc(l.url)}">${pictureTag(`link-${idx + 1}`, l.name, '23%')}</a>`).join(' ')}`,
  `</div>`,
  ``,
  `<picture>`,
  `  <source media="(prefers-color-scheme: dark)" srcset="./profile/cards/footer-dark.svg">`,
  `  <img alt="git push origin main terminal" src="./profile/cards/footer-light.svg" width="100%">`,
  `</picture>`,
  ``,
];

await fs.writeFile(path.join(root, 'README.md'), readmeLines.join('\n'), 'utf8');
console.log(`Rendered ${count} SVG cards and updated README.md.`);
