import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const root = process.cwd();
const configPath = path.join(root, 'profile/config.json');
const previewPath = path.join(root, 'profile/preview.html');

const config = JSON.parse((await fs.readFile(configPath, 'utf8')).replace(/^\uFEFF/, ''));

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  }[c]));

function renderReadmeBody(theme) {
  const img = (name, alt, cls = 'w100') =>
    `<img class="${cls}" src="./cards/${name}-${theme}.svg" alt="${esc(alt)}">`;

  return [
    img('header', `${config.profile.name} profile header`),
    img('about', `About ${config.profile.name}`),
    img('stack', 'Tech stack'),
    `<div class="row-2">${img('stats', 'GitHub stats', 'w49')}${img('languages', 'Most used languages', 'w49')}</div>`,
    img('streak', 'Contribution streak'),
    img('projects', 'Featured projects'),
    `<div class="row-2"><a href="${esc(config.projects[0].url)}" target="_blank" rel="noreferrer">${img('project-1', config.projects[0].name, 'w100')}</a><a href="${esc(config.projects[1].url)}" target="_blank" rel="noreferrer">${img('project-2', config.projects[1].name, 'w100')}</a></div>`,
    `<div class="row-2"><a href="${esc(config.projects[2].url)}" target="_blank" rel="noreferrer">${img('project-3', config.projects[2].name, 'w100')}</a><a href="${esc(config.projects[3].url)}" target="_blank" rel="noreferrer">${img('project-4', config.projects[3].name, 'w100')}</a></div>`,
    `<div class="row-4">${config.links
      .map(
        (l, idx) =>
          `<a href="${esc(l.url)}" target="_blank" rel="noreferrer">${img(`link-${idx + 1}`, l.name, 'w100')}</a>`
      )
      .join('')}</div>`,
    img('footer', 'git push origin main'),
  ].join('\n');
}

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(config.profile.name)} — GitHub README Cards Preview</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px 16px 48px;
      background: #e9ecef;
      color: #1f2328;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
    }
    .toolbar {
      max-width: 1840px;
      margin: 0 auto 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      padding: 12px 18px;
      background: #ffffff;
      border: 1px solid #d0d7de;
      border-radius: 10px;
    }
    .toolbar h1 {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
    }
    .toolbar .meta {
      font-size: 13px;
      color: #656d76;
    }
    .grid {
      max-width: 1840px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(896px, 896px));
      justify-content: center;
      gap: 28px;
    }
    .gh-frame {
      width: 896px;
      border-radius: 8px;
      overflow: hidden;
      border: 1px solid #d0d7de;
      background: #ffffff;
    }
    .gh-frame.dark {
      background: #0d1117;
      border-color: #30363d;
      color: #e6edf3;
    }
    .gh-bar {
      padding: 10px 16px;
      font-size: 12px;
      font-weight: 600;
      border-bottom: 1px solid #d0d7de;
      background: #f6f8fa;
      display: flex;
      justify-content: space-between;
    }
    .gh-frame.dark .gh-bar {
      background: #161b22;
      border-bottom-color: #30363d;
    }
    .readme {
      padding: 24px 32px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    img { display: block; height: auto; }
    .w100 { width: 100%; }
    .row-2 {
      display: flex;
      justify-content: center;
      gap: 2%;
    }
    .row-2 > .w49,
    .row-2 > a {
      width: 49%;
      display: block;
    }
    .row-4 {
      display: flex;
      justify-content: center;
      gap: 2.66%;
    }
    .row-4 > a {
      width: 23%;
      display: block;
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <h1>${esc(config.profile.name)} — Animated Profile Cards Preview</h1>
    <span class="meta">GitHub README width: 896px · Light &amp; Dark side-by-side</span>
  </div>
  <div class="grid">
    <section class="gh-frame light">
      <div class="gh-bar"><span>README.md — Light mode</span><span>896px</span></div>
      <div class="readme">${renderReadmeBody('light')}</div>
    </section>
    <section class="gh-frame dark">
      <div class="gh-bar"><span>README.md — Dark mode</span><span>896px</span></div>
      <div class="readme">${renderReadmeBody('dark')}</div>
    </section>
  </div>
</body>
</html>
`;

await fs.writeFile(previewPath, html, 'utf8');
console.log('Generated profile/preview.html');

if (process.argv.includes('--build-only')) {
  process.exit(0);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

const port = Number(process.env.PORT || 4173);
const server = http.createServer(async (req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const rel = urlPath === '/' ? 'profile/preview.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(root, rel);

  if (!fullPath.startsWith(root)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const content = await fs.readFile(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Preview server running at http://127.0.0.1:${port}/profile/preview.html`);
});
