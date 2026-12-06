// Renders the app icons from SVG with headless Chrome (Hebrew text needs a real font engine).
// Run from apps/mobile: node assets/icon-src/render.js   (Windows; set CHROME=path to override)
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(__dirname, '..');
const FONT = "Arial, 'Segoe UI', sans-serif";

const BG = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#3a3a3a"/><stop offset="1" stop-color="#262626"/></linearGradient></defs>
  <rect width="1024" height="1024" fill="url(#g)"/>`;

/** The mark, drawn on a 1024 canvas around the centre; `scale` shrinks it for the adaptive safe zone. */
function mark(scale, color = '#ffffff', accent = "#ffffff") {
  const cells = [0, 1, 2, 3]
    .map((i) => `<rect x="${222 + i * 150}" y="590" width="130" height="92" rx="22" fill="${i === 1 ? accent : color}" opacity="${i === 1 ? 1 : 0.35}"/>`)
    .join('');
  return `<g transform="translate(512 512) scale(${scale}) translate(-512 -512)">
    <text x="512" y="500" text-anchor="middle" direction="rtl" font-family="${FONT}" font-weight="700" font-size="280" fill="${color}">שבצ״ק</text>
    ${cells}
  </g>`;
}

const variants = {
  'icon.png': { size: 1024, svg: BG + mark(1) },
  'android-icon-background.png': { size: 512, svg: BG },
  'android-icon-foreground.png': { size: 512, svg: mark(0.72) },
  'android-icon-monochrome.png': { size: 432, svg: mark(0.72, '#ffffff', '#ffffff') },
  'favicon.png': { size: 48, svg: BG + mark(1) },
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shavzak-icon-'));
for (const [name, { size, svg }] of Object.entries(variants)) {
  const html = path.join(tmp, name + '.html');
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block}</style>
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">${svg}</svg>`);
  execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
    `--window-size=${size},${size}`, `--screenshot=${path.join(OUT, name)}`, pathToFileURL(html).href], { stdio: 'ignore' });
  console.log('wrote', name);
}
fs.rmSync(tmp, { recursive: true, force: true });
