#!/usr/bin/env node
/**
 * Turn page-export.js into a bookmarklet.
 *
 *   node make-bookmarklet.js
 *
 * Writes:
 *   bookmarklet.txt   - the javascript: URL to paste into a bookmark
 *   bookmarklet.html  - a page with a draggable link (easiest way to install)
 *
 * Two things this has to get right:
 *  - `//` line comments would swallow the rest of the script if newlines were
 *    lost, so newlines are preserved (percent-encoded), and comments are
 *    stripped anyway to save space.
 *  - the script is an async IIFE, so evaluating it yields a Promise. A
 *    bookmarklet whose completion value isn't undefined makes the browser
 *    navigate to that value. `void 0` at the end prevents that.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const src = fs.readFileSync(path.join(DIR, 'page-export.js'), 'utf8');

/**
 * Strip comments without touching strings, template literals or regex
 * literals. A regex-based approach gets this wrong on `//` inside a string
 * (this file has plenty: 'confluence://', URLs, etc.), so walk the text.
 */
function stripComments(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  // crude but sufficient: a '/' starts a regex only where a value can't precede
  const regexAllowedBefore = /[([{,;:!&|?+\-*/%=~^<>]\s*$|\b(return|typeof|instanceof|in|of|new|delete|void|case|do|else)\s*$/;

  while (i < n) {
    const c = code[i];
    const d = code[i + 1];

    if (c === '/' && d === '/') {                  // line comment
      while (i < n && code[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && d === '*') {                  // block comment
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {     // string / template
      const quote = c;
      out += c; i++;
      while (i < n) {
        if (code[i] === '\\') { out += code[i] + code[i + 1]; i += 2; continue; }
        out += code[i];
        if (code[i] === quote) { i++; break; }
        i++;
      }
      continue;
    }
    if (c === '/' && regexAllowedBefore.test(out)) { // regex literal
      out += c; i++;
      let inClass = false;
      while (i < n) {
        if (code[i] === '\\') { out += code[i] + code[i + 1]; i += 2; continue; }
        if (code[i] === '[') inClass = true;
        else if (code[i] === ']') inClass = false;
        else if (code[i] === '/' && !inClass) { out += code[i]; i++; break; }
        out += code[i]; i++;
      }
      while (i < n && /[gimsuy]/.test(code[i])) { out += code[i]; i++; }
      continue;
    }
    out += c; i++;
  }
  return out;
}

const stripped = stripComments(src)
  .split('\n')
  .map(l => l.replace(/[ \t]+$/, ''))
  .filter(l => l.trim() !== '')
  .map(l => l.replace(/^[ \t]+/, ''))      // leading indent is pure weight here
  .join('\n');

// keep the completion value undefined so the browser doesn't navigate
const payload = stripped + '\nvoid 0;';
const url = 'javascript:' + encodeURIComponent(payload);

if (url.length > 65000) {
  console.error(`bookmarklet would be ${url.length.toLocaleString()} characters; browsers reject bookmarks over ~64k.`);
  console.error('Use the browser extension or paste page-export.js into the console instead.');
  process.exit(1);
}
fs.writeFileSync(path.join(DIR, 'bookmarklet.txt'), url, 'utf8');

const esc = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
fs.writeFileSync(path.join(DIR, 'bookmarklet.html'), `<!doctype html>
<meta charset="utf-8">
<title>Install the Confluence export bookmarklet</title>
<style>
  body { font: 15px/1.6 system-ui, sans-serif; max-width: 40rem; margin: 3rem auto; padding: 0 1rem; }
  .bm { display: inline-block; padding: .6rem 1.1rem; background: #0052CC; color: #fff;
        border-radius: 6px; text-decoration: none; font-weight: 600; }
  code { background: #f1f2f4; padding: .1rem .3rem; border-radius: 3px; }
  ol { padding-left: 1.2rem; } li { margin: .5rem 0; }
</style>
<h1>Confluence → Markdown bookmarklet</h1>
<p><strong>Drag this button onto your bookmarks bar:</strong></p>
<p><a class="bm" href="${esc(url)}">Confluence export</a></p>
<ol>
  <li>Press <code>Ctrl+Shift+B</code> if the bookmarks bar is hidden.</li>
  <li>Drag the blue button up onto the bar.</li>
  <li>Open a Confluence design page, then click the bookmark.</li>
  <li>Open the console (<code>F12</code>) to watch progress — the export still logs there.</li>
</ol>
<p>If dragging is blocked, right-click the bookmarks bar → <em>Add page</em>, then paste
the contents of <code>bookmarklet.txt</code> into the URL field.</p>
<p>Payload: ${url.length.toLocaleString()} characters.</p>
`, 'utf8');

console.log(`source      ${src.length.toLocaleString()} chars`);
console.log(`stripped    ${stripped.length.toLocaleString()} chars`);
console.log(`bookmarklet ${url.length.toLocaleString()} chars (url-encoded)`);
console.log('');
console.log('wrote bookmarklet.txt and bookmarklet.html');
if (url.length > 65000) console.log('WARNING: over 64k — may be rejected by the bookmark store.');
