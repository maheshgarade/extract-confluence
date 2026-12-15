#!/usr/bin/env node
/**
 * Chrome Web Store images, made from the real popup and settings page with
 * demo content (no real company data):
 *
 *   node make-store-assets.js
 *
 * Writes dist/store-assets/:
 *   screenshot-1-popup.jpg      1280x800
 *   screenshot-2-zip.jpg        1280x800
 *   screenshot-3-settings.jpg   1280x800
 *   promo-small-440x280.jpg     440x280
 *   promo-marquee-1400x560.jpg  1400x560 (optional in the store)
 * (store-icon-128.png comes from build-extension.js)
 *
 * Renders with a local headless Edge or Chrome, then converts to JPEG (the
 * store wants JPEG or 24-bit PNG without transparency). Windows only, for the
 * JPEG step (PowerShell + System.Drawing).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const EXT = path.join(DIR, 'extension');
const OUT = path.join(DIR, 'dist', 'store-assets');
const WORK = path.join(OUT, '_html');

const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const browser = BROWSERS.find(p => fs.existsSync(p));
if (!browser) { console.error('No Edge or Chrome found.'); process.exit(1); }

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(path.join(WORK, 'icons'), { recursive: true });
for (const f of ['popup.css', 'options.css', 'settings.js', 'popup.js', 'options.js']) fs.copyFileSync(path.join(EXT, f), path.join(WORK, f));
for (const f of fs.readdirSync(path.join(EXT, 'icons'))) fs.copyFileSync(path.join(EXT, 'icons', f), path.join(WORK, 'icons', f));

// ── demo data ───────────────────────────────────────────────────────────
const PAGE_TITLE = 'Customer Onboarding — Solution Design';
const ZIP = 'Customer-Onboarding-Solution-Design_123456_2026-12-16_1432.zip';

// A stand-in for the chrome.* APIs so the real popup / settings page render.
const stub = ({ sites, granted, probe, script }) => `<script>
window.chrome = {
  runtime: { id: 'demo', lastError: undefined, onMessage: { addListener(f) { window.__listener = f; } }, openOptionsPage() {} },
  storage: { sync: { get: async d => ({ ...d, sites: ${JSON.stringify(sites)} }), set: async () => {} } },
  permissions: { contains: async ({ origins }) => origins.every(o => ${JSON.stringify(granted)}.includes(o)), request: async () => true, remove: async () => true },
  tabs: { query: async () => [{ id: 1, url: 'https://wiki.example.com/pages/viewpage.action?pageId=123456' }] },
  scripting: { executeScript: async o => (o.func && o.func.name === 'probePage') ? [{ result: ${JSON.stringify(probe)} }] : [{}] },
};
window.addEventListener('load', () => setTimeout(() => { ${script || ''} }, 300));
</script>`;

const popupScript = `
  const send = m => window.__listener({ source: 'confluence-export', ...m }, { tab: { id: 1 } });
  [
    '[1/80] depth 0 · ${PAGE_TITLE} (6 images, 9 comments)',
    '[2/80] included · Shared field rules (2 images, 0 comments)',
    '[3/80] depth 1 · Address validation (1 images, 2 comments)',
    '[4/80] depth 1 · jira.example.com · ACME-482 Onboard business customer (3 files, 5 comments)',
    '[5/80] depth 1 · Error messages (0 images, 1 comments)',
  ].forEach(t => send({ type: 'log', text: t }));
  send({ type: 'done', file: '${ZIP}', counts: { pages: 6, issues: 2, files: 17, comments: 21, unfollowed: 3 }, warnings: [] });`;

function page(file, html, stubOpts) {
  const out = html.replace('<script src="settings.js"></script>', stub(stubOpts) + '\n<script src="settings.js"></script>');
  fs.writeFileSync(path.join(WORK, file), out);
}
page('popup-demo.html', fs.readFileSync(path.join(EXT, 'popup.html'), 'utf8'), {
  sites: [{ type: 'jira', url: 'https://jira.example.com' }],
  granted: ['https://jira.example.com/*'],
  probe: { kind: 'confluence', id: '123456', title: PAGE_TITLE, running: false, protocol: 'https:', origin: 'https://wiki.example.com' },
  script: popupScript,
});
page('options-demo.html', fs.readFileSync(path.join(EXT, 'options.html'), 'utf8'), {
  sites: [{ type: 'jira', url: 'https://jira.example.com' }, { type: 'confluence', url: 'https://docs.example.com' }],
  granted: ['https://jira.example.com/*'],
  probe: {},
});

// ── frames ──────────────────────────────────────────────────────────────
const CSS = `
  * { box-sizing: border-box; margin: 0; }
  html, body { width: 1280px; height: 800px; overflow: hidden; }
  body { font: 16px/1.5 "Segoe UI", system-ui, sans-serif; color: #1d2939;
         background: linear-gradient(135deg, #ecfeff 0%, #f0f9ff 45%, #f8fafc 100%); display: flex; align-items: center; padding: 0 70px; gap: 60px; }
  .text { flex: 0 0 470px; }
  .brand { display: flex; align-items: center; gap: 10px; color: #0e7490; font-weight: 600; margin-bottom: 18px; }
  h1 { font-size: 38px; line-height: 1.2; margin-bottom: 18px; letter-spacing: -0.5px; }
  p.lead { font-size: 18px; color: #475467; margin-bottom: 18px; }
  ul { padding-left: 0; list-style: none; }
  li { padding-left: 28px; position: relative; margin: 9px 0; color: #344054; }
  li::before { content: ''; position: absolute; left: 0; top: 7px; width: 14px; height: 14px; border-radius: 4px; background: #0e7490; }
  .card { background: #fff; border-radius: 14px; box-shadow: 0 20px 50px rgba(16,24,40,.16), 0 2px 6px rgba(16,24,40,.08); overflow: hidden; }
  iframe { border: 0; display: block; }
  code, pre { font-family: Consolas, "Cascadia Mono", monospace; }
`;
const frame = (file, body) => fs.writeFileSync(path.join(WORK, file),
  `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${body}</body></html>`);
const brand = '<div class="brand"><img src="icons/icon32.png" width="26" height="26" alt="">Page Export for Confluence and Jira</div>';

frame('shot-1.html', `
<div class="text">${brand}
  <h1>Export a Confluence page or Jira issue as one AI-ready zip</h1>
  <p class="lead">One click on the page you are reading. Linked pages and issues come along, to the depth you choose.</p>
  <ul>
    <li>Markdown with real tables, lists, links and images</li>
    <li>The original source, every file, every comment</li>
    <li>Your own browser login: no tokens, nothing sent anywhere</li>
  </ul>
</div>
<div class="card" style="width:404px;height:690px;padding:12px;background:#f9fafb">
  <iframe src="popup-demo.html" width="380" height="666" scrolling="no"></iframe>
</div>`);

const tree = `<span style="color:#0e7490;font-weight:600">${ZIP.replace('.zip', '/')}</span>
├── README.md
├── <b>INDEX.md</b>                 <span style="color:#667085">start here</span>
├── manifest.json            <span style="color:#667085">items, files, what was left out</span>
├── pages/
│   ├── 123456-customer-onboarding-solution-design.md
│   ├── 123456-customer-onboarding-solution-design.storage.html
│   ├── 123456-customer-onboarding-solution-design.comments.json
│   ├── 123470-shared-field-rules.md
│   └── 123488-address-validation.md
├── issues/
│   ├── jira.example.com_ACME-482-onboard-business-customer.md
│   └── jira.example.com_ACME-482.json
└── attachments/
    ├── 123456/onboarding-screen.png
    ├── 123456/Order flow.png
    └── jira.example.com_ACME-482/Product catalog.xlsx`;
const md = `<span style="color:#0e7490">## Customer details</span>

The agent enters the company data and uploads
the trade license[^c1].

| Field          | Rule                    |
| -------------- | ----------------------- |
| Company name   | Mandatory, max 120      |
| Trade license  | Mandatory, PDF or image |

![onboarding-screen.png](../attachments/123456/
onboarding-screen.png)

<span style="color:#667085">[^c1]: Inline comment on "trade license":
Is the expiry date checked? ↳ Yes, it must be
in the future.</span>`;
frame('shot-2.html', `
<div class="text" style="flex-basis:400px">${brand}
  <h1>Everything in one zip, ready for AI</h1>
  <p class="lead">Readable Markdown for people and AI tools, plus the original source for anything that needs the details.</p>
  <ul>
    <li>Images and files placed where they appear in the text</li>
    <li>Inline comments marked at the exact sentence</li>
    <li>A manifest of every item, and of what was not included and why</li>
  </ul>
</div>
<div style="display:flex;flex-direction:column;gap:22px;flex:1">
  <div class="card" style="padding:18px 20px"><pre style="font-size:13.5px;line-height:1.5">${tree}</pre></div>
  <div class="card" style="padding:16px 20px;margin-left:120px"><pre style="font-size:13px;line-height:1.45">${md}</pre></div>
</div>`);

frame('shot-3.html', `
<div class="text" style="flex-basis:400px">${brand}
  <h1>Follow links from Jira to Confluence</h1>
  <p class="lead">Connect your other sites, and a Jira epic comes out together with its design pages, in the same zip.</p>
  <ul>
    <li>Chrome asks you once per site</li>
    <li>Read-only, with your normal login on each site</li>
    <li>Share one setup with your team as a settings file</li>
  </ul>
</div>
<div class="card" style="width:700px;height:700px">
  <iframe src="options-demo.html" width="760" height="1500" scrolling="no" style="transform:scale(.92);transform-origin:0 0;margin:-14px 0 0 -10px"></iframe>
</div>`);

fs.writeFileSync(path.join(WORK, 'promo.html'), `<!doctype html><html><head><meta charset="utf-8"><style>
  * { margin: 0; box-sizing: border-box; }
  html, body { width: 440px; height: 280px; overflow: hidden; }
  body { font-family: "Segoe UI", system-ui, sans-serif; background: linear-gradient(135deg, #0e7490, #155e75); color: #fff;
         display: flex; flex-direction: column; justify-content: center; padding: 0 34px; }
  .row { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; }
  .tile { width: 72px; height: 72px; border-radius: 16px; background: #fff; display: flex; align-items: center; justify-content: center; }
  h1 { font-size: 25px; line-height: 1.15; font-weight: 700; }
  p { font-size: 15px; color: #cffafe; line-height: 1.4; }
</style></head><body>
  <div class="row"><div class="tile"><img src="icons/icon48.png" width="48" height="48" alt=""></div>
  <h1>Page Export<br>for Confluence and Jira</h1></div>
  <p>Any page or issue, with what it links to,<br>as one AI-ready zip. No tokens, nothing uploaded.</p>
</body></html>`);

fs.writeFileSync(path.join(WORK, 'marquee.html'), `<!doctype html><html><head><meta charset="utf-8"><style>
  * { margin: 0; box-sizing: border-box; }
  html, body { width: 1400px; height: 560px; overflow: hidden; }
  body { font-family: "Segoe UI", system-ui, sans-serif; background: linear-gradient(120deg, #0e7490 0%, #155e75 60%, #164e63 100%); color: #fff;
         display: flex; align-items: center; padding: 0 90px; gap: 70px; }
  .left { flex: 1; }
  .row { display: flex; align-items: center; gap: 22px; margin-bottom: 26px; }
  .tile { width: 96px; height: 96px; border-radius: 22px; background: #fff; display: flex; align-items: center; justify-content: center; }
  h1 { font-size: 46px; line-height: 1.1; font-weight: 700; }
  p { font-size: 24px; color: #cffafe; line-height: 1.45; max-width: 640px; }
  .card { width: 470px; background: #fff; color: #1d2939; border-radius: 16px; padding: 22px 24px; box-shadow: 0 24px 60px rgba(0,0,0,.35); }
  pre { font: 15px/1.6 Consolas, monospace; }
</style></head><body>
  <div class="left">
    <div class="row"><div class="tile"><img src="icons/icon128.png" width="72" height="72" alt=""></div>
    <h1>Page Export<br>for Confluence and Jira</h1></div>
    <p>Any page or issue, with the pages and issues it links to, as one AI-ready zip. Your own login, nothing uploaded.</p>
  </div>
  <div class="card"><pre><b style="color:#0e7490">Customer-Onboarding_123456/</b>
├── INDEX.md
├── manifest.json
├── pages/   <span style="color:#667085">Markdown + source</span>
├── issues/  <span style="color:#667085">Jira, every field</span>
└── attachments/
    ├── onboarding-screen.png
    └── Product catalog.xlsx</pre></div>
</body></html>`);

// ── render + convert ────────────────────────────────────────────────────
function render(html, png, w, h) {
  execFileSync(browser, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    '--force-device-scale-factor=1', '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${path.join(WORK, 'profile')}`, '--virtual-time-budget=4000',
    `--window-size=${w},${h}`, `--screenshot=${png}`, 'file:///' + path.join(WORK, html).replace(/\\/g, '/'),
  ], { stdio: 'ignore', timeout: 60000 });
}
const jobs = [
  ['shot-1.html', 'screenshot-1-popup', 1280, 800],
  ['shot-2.html', 'screenshot-2-zip', 1280, 800],
  ['shot-3.html', 'screenshot-3-settings', 1280, 800],
  ['promo.html', 'promo-small-440x280', 440, 280],
  ['marquee.html', 'promo-marquee-1400x560', 1400, 560],
];
const ps = [];
for (const [html, name, w, h] of jobs) {
  const png = path.join(WORK, name + '.png');
  render(html, png, w, h);
  if (!fs.existsSync(png)) { console.error('render failed: ' + html); process.exit(1); }
  ps.push(`$i=[System.Drawing.Image]::FromFile('${png}'); $b=New-Object System.Drawing.Bitmap ${w},${h},([System.Drawing.Imaging.PixelFormat]::Format24bppRgb); ` +
          `$g=[System.Drawing.Graphics]::FromImage($b); $g.Clear([System.Drawing.Color]::White); $g.DrawImage($i,0,0,${w},${h}); ` +
          `$p=New-Object System.Drawing.Imaging.EncoderParameters 1; $p.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]92); ` +
          `$c=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }; ` +
          `$b.Save('${path.join(OUT, name + '.jpg')}',$c,$p); $g.Dispose(); $b.Dispose(); $i.Dispose()`);
}
execFileSync('powershell', ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Drawing; ' + ps.join('; ')], { stdio: 'inherit' });
let bad = 0;
for (const [, name, w, h] of jobs) {
  const f = path.join(OUT, name + '.jpg');
  const size = fs.existsSync(f) ? fs.statSync(f).size : 0;
  if (size < 1000) { console.error('FAILED ' + f); bad++; } else console.log(`wrote ${f} (${w}x${h}, ${Math.round(size / 1024)} KB)`);
}
if (bad) process.exit(1);
fs.rmSync(WORK, { recursive: true, force: true });
