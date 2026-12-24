import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const cardsDir = path.join(root, 'profile/cards');
const configPath = path.join(root, 'profile/config.json');
const readmePath = path.join(root, 'README.md');

const config = JSON.parse((await fs.readFile(configPath, 'utf8')).replace(/^\uFEFF/, ''));

function validateXmlTags(svg, fileName) {
  // Check for bare unescaped ampersands (outside entities)
  const bareAmp = svg.match(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/);
  if (bareAmp) {
    throw new Error(`${fileName}: Unescaped '&' found near "${svg.slice(Math.max(0, bareAmp.index - 15), bareAmp.index + 25)}"`);
  }

  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  let match;
  while ((match = tagRe.exec(svg)) !== null) {
    const [, closing, tagName, , selfClosing] = match;
    if (closing) {
      const top = stack.pop();
      if (top !== tagName) {
        throw new Error(`${fileName}: Mismatched closing tag </${tagName}> (expected </${top || 'none'}>)`);
      }
    } else if (!selfClosing) {
      stack.push(tagName);
    }
  }
  if (stack.length > 0) {
    throw new Error(`${fileName}: Unclosed tag(s): ${stack.join(', ')}`);
  }
}

const files = (await fs.readdir(cardsDir)).filter((f) => f.endsWith('.svg')).sort();
if (files.length === 0) {
  throw new Error('No SVG files found in profile/cards');
}

const expectedBase = [
  'header',
  'about',
  'stack',
  'stats',
  'languages',
  'streak',
  'projects',
  'footer',
  ...config.projects.map((_, i) => `project-${i + 1}`),
  ...config.links.map((_, i) => `link-${i + 1}`),
];

for (const base of expectedBase) {
  for (const theme of ['light', 'dark']) {
    const expected = `${base}-${theme}.svg`;
    if (!files.includes(expected)) {
      throw new Error(`Missing expected card: ${expected}`);
    }
  }
}

for (const file of files) {
  const svg = await fs.readFile(path.join(cardsDir, file), 'utf8');

  if (!svg.startsWith('<svg ') || !svg.endsWith('</svg>')) {
    throw new Error(`${file}: Must start with <svg ...> and end with </svg>`);
  }
  if (!svg.includes('xmlns="http://www.w3.org/2000/svg"') || !/viewBox="0 0 \d+ \d+"/.test(svg)) {
    throw new Error(`${file}: Missing xmlns or viewBox`);
  }
  if (/<script\b/i.test(svg) || /\son[a-z]+\s*=/i.test(svg) || /javascript:/i.test(svg)) {
    throw new Error(`${file}: Disallowed script or event handler found`);
  }
  if (/<a\b/i.test(svg)) {
    throw new Error(`${file}: SVG cards loaded as <img> must not contain <a> links`);
  }
  const externalUrls = svg.match(/https?:\/\/[^\s"'<>)]+/g) || [];
  const disallowedUrls = externalUrls.filter((u) => u !== 'http://www.w3.org/2000/svg');
  if (disallowedUrls.length > 0) {
    throw new Error(`${file}: External URL(s) not allowed in SVG: ${disallowedUrls.join(', ')}`);
  }
  if (svg.includes('<text') && !svg.includes("src:url('data:font/woff2;base64,")) {
    throw new Error(`${file}: Missing base64 embedded JetBrains Mono font`);
  }
  if (!svg.includes('prefers-reduced-motion:reduce')) {
    throw new Error(`${file}: Missing prefers-reduced-motion rule`);
  }

  validateXmlTags(svg, file);
}

const readme = await fs.readFile(readmePath, 'utf8');
const refs = [...readme.matchAll(/\.\/profile\/cards\/([a-z0-9-]+\.svg)/gi)].map((m) => m[1]);
for (const ref of refs) {
  if (!files.includes(ref)) {
    throw new Error(`README.md references missing card: ${ref}`);
  }
}
const imgs = [...readme.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
for (const img of imgs) {
  if (!/\balt="[^"]+"/i.test(img)) {
    throw new Error(`README.md <img> missing non-empty alt text: ${img}`);
  }
}

console.log(`Validated ${files.length} SVG cards and ${refs.length} README card references.`);
