#!/usr/bin/env node
/**
 * Build the browser extension from the one extractor source.
 *
 *   node build-extension.js
 *
 * 1. copies page-export.js -> extension/page-export.js (same code the
 *    console / bookmarklet route uses, so both stay in step)
 * 2. draws the icons (extension/icons/icon{16,32,48,128}.png)
 * 3. checks the manifest and packs dist/page-export-<version>.zip,
 *    the file you upload to the Chrome Web Store.
 *
 * No npm packages: Node's own zlib does the PNG and zip compression.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DIR = __dirname;
const EXT = path.join(DIR, 'extension');
const DIST = path.join(DIR, 'dist');

// ── 1. extractor ─────────────────────────────────────────────────────────
fs.copyFileSync(path.join(DIR, 'page-export.js'), path.join(EXT, 'page-export.js'));
if (fs.existsSync(path.join(EXT, 'extractor.js'))) fs.unlinkSync(path.join(EXT, 'extractor.js'));   // old name

// ── 2. icons ─────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function png(size, rgba) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Shapes on a 0..1 canvas: teal rounded square, white page with a folded
// corner, teal down-arrow on the page. 4x4 supersampling for smooth edges.
function shade(x, y) {
  const inRound = (x0, y0, x1, y1, r) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  const TEAL = [14, 116, 144], WHITE = [255, 255, 255], FOLD = [186, 230, 240];
  if (!inRound(0.04, 0.04, 0.96, 0.96, 0.2)) return null;
  // page
  const px0 = 0.27, py0 = 0.17, px1 = 0.73, py1 = 0.83, f = 0.14;
  const onPage = x >= px0 && x <= px1 && y >= py0 && y <= py1 && !(x > px1 - f && y < py0 + f && (x - (px1 - f)) > (y - py0));
  if (onPage) {
    if (x > px1 - f && y < py0 + f) return FOLD;
    // arrow: shaft + head
    const ax = 0.5;
    if (Math.abs(x - ax) <= 0.055 && y >= 0.33 && y <= 0.56) return TEAL;
    if (y >= 0.52 && y <= 0.7 && Math.abs(x - ax) <= (0.7 - y) * 0.95) return TEAL;
    if (y >= 0.73 && y <= 0.77 && x >= 0.36 && x <= 0.64) return TEAL;
    return WHITE;
  }
  return TEAL;
}

// pad: transparent margin in pixels (the Web Store icon wants 96x96 art on 128x128)
function drawIcon(size, pad = 0) {
  const buf = Buffer.alloc(size * size * 4);
  const S = 4;
  const inner = size - 2 * pad;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const u = (px - pad + (sx + 0.5) / S) / inner, v = (py - pad + (sy + 0.5) / S) / inner;
        const c = u < 0 || u > 1 || v < 0 || v > 1 ? null : shade(u, v);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
      }
      const i = (py * size + px) * 4;
      if (a) { buf[i] = Math.round(r / a); buf[i + 1] = Math.round(g / a); buf[i + 2] = Math.round(b / a); }
      buf[i + 3] = Math.round(255 * a / (S * S));
    }
  }
  return png(size, buf);
}

fs.mkdirSync(path.join(EXT, 'icons'), { recursive: true });
for (const s of [16, 32, 48, 128]) fs.writeFileSync(path.join(EXT, 'icons', `icon${s}.png`), drawIcon(s));

// ── 3. check + pack ──────────────────────────────────────────────────────
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
const problems = [];
if (manifest.manifest_version !== 3) problems.push('manifest_version must be 3');
if ((manifest.description || '').length > 132) problems.push(`description is ${manifest.description.length} chars (max 132)`);
if ((manifest.name || '').length > 75) problems.push('name over 75 chars');
const referenced = [
  manifest.action && manifest.action.default_popup,
  ...Object.values(manifest.icons || {}),
  ...Object.values((manifest.action && manifest.action.default_icon) || {}),
  'page-export.js', 'popup.js', 'popup.css', 'settings.js',
  manifest.background && manifest.background.service_worker,
  manifest.options_ui && manifest.options_ui.page, 'options.js', 'options.css',
].filter(Boolean);
for (const f of referenced) if (!fs.existsSync(path.join(EXT, f))) problems.push(`missing file: ${f}`);
if (problems.length) { console.error('manifest problems:\n  ' + problems.join('\n  ')); process.exit(1); }

function listFiles(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d =>
    d.isDirectory() ? listFiles(path.join(dir, d.name), prefix + d.name + '/')
                    : [prefix + d.name]).sort();
}

function zip(entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const z = zlib.deflateRawSync(data, { level: 9 });
    const useZ = z.length < data.length;
    const body = useZ ? z : data;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(useZ ? 8 : 0, 8); lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x5A21, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(n.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, n, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(useZ ? 8 : 0, 10); ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x5A21, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, n);
    offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

const files = listFiles(EXT);
fs.mkdirSync(path.join(DIST, 'store-assets'), { recursive: true });
fs.writeFileSync(path.join(DIST, 'store-assets', 'store-icon-128.png'), drawIcon(128, 16));
const out = path.join(DIST, `page-export-${manifest.version}.zip`);
fs.writeFileSync(out, zip(files.map(f => ({ name: f, data: fs.readFileSync(path.join(EXT, f)) }))));

console.log(`extension ${manifest.name} ${manifest.version}`);
console.log(`files     ${files.join(', ')}`);
console.log(`package   ${path.relative(DIR, out)} (${fs.statSync(out).size.toLocaleString()} bytes)`);
console.log(`store icon ${path.join('dist', 'store-assets', 'store-icon-128.png')} (128x128, 96x96 artwork)`);
console.log('');
console.log('try it:   chrome://extensions -> Developer mode -> Load unpacked -> pick the extension/ folder');
console.log('publish:  upload the package above in the Chrome Web Store developer dashboard');
