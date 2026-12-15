/**
 * Page Export for Confluence and Jira — exporter
 * ==============================================
 * Exports the Confluence page or Jira issue open in this tab, plus the pages /
 * issues it links to, as ONE zip: Markdown, the original source, images and
 * files, comments, and a manifest of everything (including what was NOT
 * exported, and why).
 *
 * Runs inside your logged-in browser session: it calls the site's own REST API
 * same-origin with your session cookies. No API token, no admin help, nothing
 * sent anywhere — the file goes to your Downloads folder.
 *
 * Works on Confluence Cloud / Data Center / Server, Jira Cloud / Data Center /
 * Server, and Jira Service Management (Service Desk) portal requests.
 *
 * HOW TO RUN
 *   - Browser extension: click the extension icon, then Export.
 *   - Without the extension: open the page, press F12 -> Console, type
 *     `allow pasting` if asked, paste this whole file, press Enter.
 *     Change settings by running  window.__CONFLUENCE_EXPORT_CFG__ = { depth: 2 }
 *     before pasting, or edit CFG below.
 */
(async () => {
'use strict';

const VERSION = '2.1.0';

// ─────────────────────────────────────────────────────────────────────────
// SETTINGS — the extension passes the user's choices in; these are defaults
// ─────────────────────────────────────────────────────────────────────────
const CFG = {
  // How many link hops to follow from the page / issue you start on.
  // 0 = only this page; 1 = plus what it links to and its children.
  // Measured once on a well-linked design page: depth 2 doubled the export and
  // almost half of it was second-hop pages nobody asked for. Every link that is
  // NOT followed is listed in manifest.json "unfollowed", with the reason.
  depth:          1,
  maxPages:       80,     // pages + issues in one export; hard stop
  followChildren: true,   // Confluence child pages; Jira sub-tasks and epic children
  followLinks:    true,   // links in the text; Jira issue links and parent
  // Pages pulled in by "include page" / "excerpt include" macros are content,
  // not references: always exported, whatever depth / space / size say.
  followIncludes: true,
  sameSpaceOnly:  true,   // Confluence: skip linked pages in other spaces
  extraSpaces:    [],     // Confluence: space keys allowed anyway
  sameProjectOnly: false, // Jira: skip linked issues in other projects
  extraProjects:  [],     // Jira: project keys allowed anyway
  followFieldKeys: false, // Jira: follow issue keys found in custom fields (often another Jira)

  // Connected sites: other Confluence / Jira sites whose links are followed,
  // with your browser login on that site. Needs the browser extension (it
  // fetches them for the page) and your permission per site.
  //   [{ type: 'confluence' | 'jira', url: 'https://wiki.example.com' }]
  connectedSites: [],
  pendingSites:   [],     // configured but not allowed yet: links are listed, not followed

  maxPageTokens:  25000,  // skip LINKED pages bigger than this (0 = no limit); never the start page
  excludeTitles:  ['\\[Deprecated\\]'],  // regex, case-insensitive, on page titles / issue summaries

  // Data Center renders internal links as /display/SPACE/Page+Title with no id.
  // Resolving title -> id costs one request per unique title, cached.
  resolveTitleLinks: true,
  maxResolutions:    400,

  // Table rows whose first cell matches are left out of the Markdown (the raw
  // source keeps them): changelog and back-reference noise.
  dropTableRows: ['history log', 'other incoming links', 'incoming links'],

  // Files:
  //   'referenced' -> Confluence: images shown on the page, files linked from it,
  //                   diagram previews. Jira: every file attached to the issue.
  //   'all'        -> also every other Confluence page attachment.
  //   'none'       -> no files (the manifest still lists them).
  attachments:    'referenced',
  maxFileBytes:   25 * 1024 * 1024,   // skip one file bigger than this
  maxCrossSiteFileBytes: 40 * 1024 * 1024, // files from connected sites (message size limit)
  maxTotalBytes:  500 * 1024 * 1024,  // stop downloading files past this total
  includeComments: true,              // page / inline / issue comments, with replies
  includeHistory: false,              // Jira change history

  // Output:
  //   'zip'    -> one .zip (default)
  //   'bundle' -> one Markdown text file, no files or raw source
  output:         'zip',
  extension:      'txt',              // bundle only; .txt passes mail filters

  delayMs:        100,                // pause between requests
  timeoutMs:      30000,              // per request
  retries:        4,                  // on 429 / 5xx / network errors, with backoff

  rootId:         null,               // Confluence page id to start from (null = this tab)
  issueKey:       null,               // Jira issue key to start from (null = this tab)
};

// Settings passed in by the extension (or set by hand before pasting).
const OVERRIDE = window.__CONFLUENCE_EXPORT_CFG__;
if (OVERRIDE && typeof OVERRIDE === 'object') {
  for (const k of Object.keys(CFG)) if (k in OVERRIDE && OVERRIDE[k] !== undefined) CFG[k] = OVERRIDE[k];
  // older setting names
  if (OVERRIDE.downloadImages === false && OVERRIDE.attachments === undefined) CFG.attachments = 'none';
  if (OVERRIDE.maxImageBytes && OVERRIDE.maxFileBytes === undefined) CFG.maxFileBytes = OVERRIDE.maxImageBytes;
}
if (CFG.output === 'files') CFG.output = 'zip';   // the old multi-download mode is now the zip

// ─────────────────────────────────────────────────────────────────────────
// Progress, errors, cancel
// ─────────────────────────────────────────────────────────────────────────
const TEST = window.__CONFLUENCE_EXPORT_TEST__ || null;   // offline test harness only
const IN_EXTENSION = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id);

if (window.__CONFLUENCE_EXPORT_RUNNING__) {
  console.warn('[page-export] an export is already running in this tab');
  if (IN_EXTENSION) try { chrome.runtime.sendMessage({ source: 'confluence-export', type: 'error', text: 'An export is already running in this tab.' }, () => void chrome.runtime.lastError); } catch (_) {}
  return;
}
window.__CONFLUENCE_EXPORT_RUNNING__ = true;
window.__PAGE_EXPORT_CANCEL__ = false;

// Extension runs also show a status box on the page: the popup closes as soon
// as the user clicks elsewhere, the page does not.
let toast = null;
function showToast(text, kind) {
  if (!IN_EXTENSION || !document.body) return;
  if (!toast) {
    toast = document.createElement('div');
    toast.setAttribute('data-page-export', '');
    toast.setAttribute('role', 'status');
    Object.assign(toast.style, {
      position: 'fixed', right: '16px', bottom: '16px', zIndex: '2147483647', maxWidth: '460px',
      padding: '10px 14px', borderRadius: '8px', font: '13px/1.45 system-ui, sans-serif',
      color: '#fff', boxShadow: '0 4px 14px rgba(0,0,0,.3)', whiteSpace: 'pre-wrap', cursor: 'pointer',
    });
    toast.title = 'Click to hide';
    toast.addEventListener('click', () => { if (toast) { toast.remove(); toast = null; } });
    document.body.appendChild(toast);
  }
  toast.style.background = kind === 'error' ? '#b42318' : kind === 'done' ? '#067647' : kind === 'warn' ? '#93370d' : '#1d2939';
  toast.textContent = 'Page export: ' + text;
  if (kind === 'done' || kind === 'error') {
    const mine = toast;
    setTimeout(() => { if (toast === mine) { mine.remove(); toast = null; } }, 20000);
  }
}
function report(type, data) {
  if (type === 'done') {
    const c = data.counts || {};
    showToast(`saved ${data.file}\n${c.pages || 0} pages, ${c.issues || 0} issues, ${c.files || 0} files` +
      (c.unfollowed ? `\n${c.unfollowed} linked items not exported (listed in manifest.json)` : ''), 'done');
  } else if (type === 'error' || type === 'warn') {
    showToast(data.text, type);
  } else {
    showToast(data.text, 'log');
  }
  if (!IN_EXTENSION) return;
  try { chrome.runtime.sendMessage({ source: 'confluence-export', type, ...data }, () => void chrome.runtime.lastError); }
  catch (_) { /* popup closed or extension reloaded — the console still has everything */ }
}
const fmt   = a => a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
const log   = (...a) => { console.log('%c[page-export]', 'color:#0e7490;font-weight:bold', ...a); report('log', { text: fmt(a) }); };
const warn  = (...a) => { console.warn('[page-export]', ...a); report('warn', { text: fmt(a) }); };
const fail  = msg => { console.error('[page-export] ' + msg); report('error', { text: msg }); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

class ExportError extends Error {
  constructor(status, url, message) { super(message); this.status = status; this.url = url; }
}
class Cancelled extends Error {}
const isCancelled = () => !!window.__PAGE_EXPORT_CANCEL__;

// What a failed request means for the manifest
function reasonOf(e) {
  if (e instanceof Cancelled) return 'cancelled';
  const s = e && e.status;
  if (s === 'login') return 'login-needed';
  if (s === 'site-access') return 'site-access-not-granted';
  if (s === 401 || s === 403) return 'no-access';
  if (s === 404 || s === 410) return 'not-found';
  if (s === 413) return 'too-large';
  if (s === 0) return 'network';
  return 'error';
}

try {

// ─────────────────────────────────────────────────────────────────────────
// Which site, which page
// ─────────────────────────────────────────────────────────────────────────
const TAB_ORIGIN = (TEST && TEST.origin) || location.origin;
let origin = TAB_ORIGIN;          // site being read right now (switches with useSite)
const meta = n => { const m = document.querySelector(`meta[name="${n}"]`); return m ? m.content || '' : ''; };
const KEY_RE = /([A-Z][A-Z0-9_]{0,29}-\d+)/i;

function detectTarget() {
  if (CFG.issueKey) return { kind: 'jira', key: String(CFG.issueKey).toUpperCase(), portal: false };
  if (CFG.rootId) return { kind: 'confluence', id: String(CFG.rootId) };
  const path = location.pathname;
  const qs = new URLSearchParams(location.search);
  // Jira: /browse/KEY-1, ?selectedIssue=KEY-1, service desk agent and portal views
  let m = path.match(new RegExp('/browse/' + KEY_RE.source, 'i'))
       || path.match(new RegExp('/projects/[^/]+/(?:queues/.*?/|issues/)' + KEY_RE.source, 'i'));
  const portal = path.match(new RegExp('/servicedesk/customer/portal/[^/]+/' + KEY_RE.source, 'i'));
  if (portal) return { kind: 'jira', key: portal[1].toUpperCase(), portal: true };
  if (m) return { kind: 'jira', key: m[1].toUpperCase(), portal: false };
  const sel = qs.get('selectedIssue');
  if (sel && KEY_RE.test(sel)) return { kind: 'jira', key: sel.toUpperCase(), portal: false };
  // Confluence: /pages/123, ?pageId=123, page meta
  const c = (path.match(/\/pages\/(\d+)/) || [])[1] || qs.get('pageId') || meta('ajs-page-id') || meta('ajs-content-id');
  if (c && /^\d+$/.test(c)) return { kind: 'confluence', id: c };
  return null;
}

function contextPath(kind) {
  if (TEST && TEST.ctxPath != null) return TEST.ctxPath;
  const cp = meta('ajs-context-path');
  if (cp) return cp;
  const path = location.pathname;
  if (kind === 'confluence') return path.startsWith('/wiki') ? '/wiki' : '';
  for (const mark of ['/browse/', '/servicedesk/', '/projects/', '/secure/']) {
    const i = path.indexOf(mark);
    if (i > 0) return path.slice(0, i);
  }
  return '';
}

const target = detectTarget();
if (!target) {
  fail('No Confluence page or Jira issue found in this tab. Open a page or an issue (not a search, board or editor) and run again.');
  return;
}
const KIND = target.kind;
const siteLabel = u => u.host.replace(/[^A-Za-z0-9.-]/g, '_');
const ROOT_SITE = { kind: KIND, origin: TAB_ORIGIN, base: TAB_ORIGIN + contextPath(KIND), root: true, label: siteLabel(new URL(TAB_ORIGIN)) };
let SITE = ROOT_SITE;
let base = ROOT_SITE.base;
function useSite(site) { SITE = site; origin = site.origin; base = site.base; }

// Sites this export may read: the tab's site, connected sites, and on
// Atlassian Cloud the Jira / Confluence that share the tab's address.
const SITES = [ROOT_SITE];
const PENDING_SITES = [];
const CAN_PROXY = IN_EXTENSION || !!(TEST && TEST.proxy);
function parseSite(s) {
  let u;
  try { u = new URL(String(s.url || '')); } catch (_) { return null; }
  if (!/^https?:$/.test(u.protocol) || !['confluence', 'jira'].includes(s.type)) return null;
  return { kind: s.type, origin: u.origin, base: (u.origin + u.pathname).replace(/\/+$/, ''), root: false, label: siteLabel(u) };
}
const addSite = (list, site) => { if (site && !SITES.concat(PENDING_SITES).some(x => x.kind === site.kind && x.base === site.base)) list.push(site); };
if (/\.atlassian\.net$/i.test(new URL(TAB_ORIGIN).hostname)) {
  addSite(SITES, KIND === 'jira'
    ? { kind: 'confluence', origin: TAB_ORIGIN, base: TAB_ORIGIN + '/wiki', root: false, label: siteLabel(new URL(TAB_ORIGIN)) + '-wiki', auto: true }
    : { kind: 'jira', origin: TAB_ORIGIN, base: TAB_ORIGIN, root: false, label: siteLabel(new URL(TAB_ORIGIN)) + '-jira', auto: true });
}
for (const s of CFG.connectedSites || []) {
  const site = parseSite(s);
  if (!site) continue;
  if (site.origin !== TAB_ORIGIN && !CAN_PROXY) { addSite(PENDING_SITES, site); continue; }
  addSite(SITES, site);
}
for (const s of CFG.pendingSites || []) addSite(PENDING_SITES, parseSite(s));
function siteIn(list, url, kind) {
  let u;
  try { u = new URL(url, origin + '/'); } catch (_) { return null; }
  const full = u.origin + u.pathname;
  let best = null;
  for (const x of list) {
    if (kind && x.kind !== kind) continue;
    if (u.origin !== x.origin || !(full === x.base || full.startsWith(x.base + '/') || x.base === x.origin)) continue;
    if (!best || x.base.length > best.base.length) best = x;
  }
  return best;
}
const siteFor = (url, kind) => siteIn(SITES, url, kind);
const pendingFor = (url, kind) => siteIn(PENDING_SITES, url, kind);
const deadSites = new Set();      // connected sites where the login was refused
const capi = p => `${base}/rest/api${p}`;            // Confluence REST v1
const japi = p => `${base}/rest/api/2${p}`;          // Jira REST v2 (Cloud and DC)

// ─────────────────────────────────────────────────────────────────────────
// HTTP: timeouts, retries with backoff, Retry-After, login detection
// ─────────────────────────────────────────────────────────────────────────
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const LOGIN_RE = /login|signin|sign-in|saml|\/sso|oauth|auth\/realms|adfs/i;
const backoff = a => Math.min(30000, 600 * 2 ** a) + Math.floor(Math.random() * 300);
function retryAfterMs(res) {
  const v = res.headers.get('retry-after');
  if (!v) return null;
  const n = Number(v);
  if (!Number.isNaN(n)) return Math.min(60000, Math.max(0, n * 1000));
  const d = Date.parse(v);
  return Number.isNaN(d) ? null : Math.min(60000, Math.max(0, d - Date.now()));
}
let requestCount = 0;

function b64ToBytes(b64) {
  const bin = atob(b64 || '');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
// Other sites: the browser blocks a page from reading them, so the extension's
// background script fetches them (GET only, only sites the user allowed).
function proxyFetch(msg, signal) {
  if (TEST && TEST.proxy) return TEST.proxy(msg);
  if (!IN_EXTENSION) return Promise.resolve({ error: 'no-extension' });
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    if (signal) signal.addEventListener('abort', () => finish({ error: 'timeout' }));
    try {
      chrome.runtime.sendMessage({ source: 'page-export', type: 'pe-fetch', ...msg }, resp => {
        const err = chrome.runtime.lastError;
        finish(err ? { error: 'extension: ' + err.message } : (resp || { error: 'no answer from the extension' }));
      });
    } catch (e) { finish({ error: 'extension: ' + ((e && e.message) || e) }); }
  });
}
async function doFetch(url, { binary, headers, signal }) {
  if (new URL(url).origin === TAB_ORIGIN) {
    const res = await fetch(url, { credentials: 'same-origin', signal, headers });
    return { status: res.status, ok: res.ok, redirected: res.redirected, url: res.url, headers: res.headers,
             text: () => res.text(), bytes: async () => new Uint8Array(await res.arrayBuffer()) };
  }
  const r = await proxyFetch({ url, binary, headers, timeoutMs: CFG.timeoutMs, maxBytes: CFG.maxCrossSiteFileBytes }, signal);
  if (r.error === 'timeout') { const e = new Error('timeout'); e.name = 'AbortError'; throw e; }
  if (r.error === 'no-permission') throw new ExportError('site-access', url, 'this site is not allowed yet: allow it in the extension settings');
  if (r.error === 'no-extension') throw new ExportError('site-access', url, 'other sites can only be read by the browser extension');
  if (r.error === 'too-large') throw new ExportError(413, url, `${r.size || 'the'} bytes, over the size limit for files from other sites`);
  if (r.error === 'bad-url') throw new ExportError(400, url, 'not a web address');
  if (r.error) throw new Error(r.error);
  return { status: r.status, ok: r.ok, redirected: r.redirected, url: r.url, headers: new Headers(r.headers || {}),
           text: async () => (r.binary ? '' : r.body || ''), bytes: async () => (r.binary ? b64ToBytes(r.body) : new TextEncoder().encode(r.body || '')) };
}

async function request(url, { binary = false, headers = {} } = {}) {
  for (let attempt = 0; ; attempt++) {
    // Cancel stops the crawl, but the start page is always finished first, so a
    // cancelled export still contains at least that page.
    if (isCancelled() && docs.size > 0) throw new Cancelled('cancelled');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CFG.timeoutMs);
    let res;
    try {
      requestCount++;
      res = await doFetch(url, {
        binary,
        signal: ctrl.signal,
        headers: binary ? headers : { Accept: 'application/json', 'X-Atlassian-Token': 'no-check', ...headers },
      });
    } catch (e) {
      clearTimeout(timer);
      if (e instanceof ExportError) throw e;
      const msg = e && e.name === 'AbortError' ? `timed out after ${Math.round(CFG.timeoutMs / 1000)}s`
                                               : `network error (${(e && e.message) || e})`;
      if (attempt < CFG.retries) { warn(`${msg}, retrying`); await sleep(backoff(attempt)); continue; }
      throw new ExportError(0, url, msg);
    }
    if (RETRYABLE.has(res.status) && attempt < CFG.retries) {
      clearTimeout(timer);
      const wait = retryAfterMs(res) ?? backoff(attempt);
      warn(`server answered HTTP ${res.status}, waiting ${Math.round(wait / 1000)}s before retrying`);
      await sleep(wait);
      continue;
    }
    try {
      if (res.redirected && LOGIN_RE.test(res.url)) {
        throw new ExportError('login', url, 'redirected to a login page: your session has expired');
      }
      if (/AUTHENTICATION_DENIED|AUTHENTICATED_FAILED/.test(res.headers.get('x-seraph-loginreason') || '')) {
        throw new ExportError('login', url, 'the server did not accept your session (log in again)');
      }
      if (!res.ok) {
        let detail = '';
        try {
          const j = JSON.parse(await res.text());
          detail = j.message || (j.errorMessages || []).join('; ') || Object.values(j.errors || {}).join('; ') || '';
        } catch (_) { /* not JSON */ }
        throw new ExportError(res.status, url, `HTTP ${res.status}${detail ? ': ' + String(detail).slice(0, 200) : ''}`);
      }
      if (binary) {
        const len = Number(res.headers.get('content-length') || 0);
        if (CFG.maxFileBytes && len > CFG.maxFileBytes) throw new ExportError(413, url, `${len} bytes, over the file size limit`);
        const bytes = await res.bytes();
        if (CFG.maxFileBytes && bytes.length > CFG.maxFileBytes) throw new ExportError(413, url, `${bytes.length} bytes, over the file size limit`);
        const type = res.headers.get('content-type') || '';
        if (/text\/html/i.test(type) && LOGIN_RE.test(new TextDecoder().decode(bytes.slice(0, 2000)))) {
          throw new ExportError('login', url, 'got a login page instead of the file');
        }
        return { bytes, type };
      }
      const text = await res.text();
      try { return JSON.parse(text); }
      catch (_) {
        if (/<html|<!doctype/i.test(text.slice(0, 600))) {
          throw new ExportError('login', url, 'got a web page instead of data, usually a login or single sign-on page: your session may have expired');
        }
        throw new ExportError(res.status, url, 'the response is not valid JSON');
      }
    } catch (e) {
      if (e instanceof ExportError) throw e;
      if (e && e.name === 'AbortError') throw new ExportError(0, url, 'timed out while reading the response');
      throw new ExportError(0, url, String((e && e.message) || e));
    } finally {
      clearTimeout(timer);
    }
  }
}

// Confluence-style paging: results[] + _links.next
async function getAllResults(url, limit = 2000) {
  const out = [];
  let next = url;
  let guard = 0;
  while (next && guard++ < 100 && out.length < limit) {
    const j = await request(next);
    out.push(...(j.results || []));
    const n = j._links && j._links.next;
    next = n ? (/^https?:/.test(n) ? n : (j._links.base || base) + n) : null;
  }
  return out;
}
// Service desk paging: values[] + isLastPage
async function getAllValues(url, headers) {
  const out = [];
  let start = 0;
  for (let guard = 0; guard < 100; guard++) {
    const j = await request(`${url}${url.includes('?') ? '&' : '?'}start=${start}&limit=100`, { headers });
    const vals = j.values || [];
    out.push(...vals);
    if (j.isLastPage !== false || !vals.length) break;
    start += vals.length;
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────
// HTML -> Markdown (Confluence view / storage HTML, Jira rendered HTML)
// ─────────────────────────────────────────────────────────────────────────
const SKIP_SELECTORS = [
  'style', 'script', 'noscript', 'template',
  '.toc-macro', '[data-macro-name="toc"]',
  '.plugin_pagetree', '.pagetree', '.child-display',
  '.confluence-information-macro-icon', '.aui-icon',
  '.expand-control-icon',
  '.conf-macro-render-error',
  '#comments-section', '.comment-actions',
];
function shouldSkip(el) {
  for (const sel of SKIP_SELECTORS) { try { if (el.matches(sel)) return true; } catch (_) {} }
  return false;
}

// Per-render state; renderMd() resets it
let R = null;
function newRenderState(container, space) {
  return { container, space, titleLinks: [], pageImages: [], imgRefs: [], fileRefs: [], diagrams: [], externalLinks: [], mentions: [], commentMarkers: [] };
}

/**
 * draw.io / Gliffy macros render their config as a base64 JSON blob in the
 * page text. Keep only the diagram name; the PNG preview is fetched by name.
 */
const B64_RUN = /[A-Za-z0-9+/]{200,}={0,2}/g;
function decodeDiagramBlob(b64) {
  try {
    const j = JSON.parse(atob(b64));
    const name = j.diagramName || j.previewName || j.diagramDisplayName || '';
    if (!name) return '';
    const clean = String(name).replace(/\.(png|svg|jpe?g)$/i, '');
    R.pageImages.push(clean);
    R.diagrams.push(clean);
    return `[diagram: ${clean}](pe-diagram://${R.diagrams.length - 1})`;
  } catch (_) {
    return '';
  }
}

const mdText = s => String(s || '').replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
const safeDecode = s => { try { return decodeURIComponent(s); } catch (_) { return s; } };

/** Where a file behind a URL can be downloaded, for Confluence and Jira. */
function fileRefFromUrl(raw, hint = {}) {
  let u;
  try { u = new URL(raw, origin + '/'); } catch (_) { return null; }
  if (u.origin !== origin) return { external: u.href };
  let m = u.pathname.match(/\/download\/(?:attachments|thumbnails)\/(\d+)\/([^/]+)$/);
  if (m) {
    u.pathname = u.pathname.replace('/download/thumbnails/', '/download/attachments/');
    return { url: u.href, container: hint.container || m[1], filename: hint.filename || safeDecode(m[2]) };
  }
  m = u.pathname.match(/\/secure\/(?:attachment|thumbnail)\/(\d+)\/([^/]*)$/);
  if (m) return { attId: m[1], url: /\/secure\/thumbnail\//.test(u.pathname) ? null : u.href,
                  container: hint.container || null, filename: hint.filename || (m[2] && !/^_thumb_/.test(m[2]) ? safeDecode(m[2]) : null) };
  m = u.pathname.match(/\/rest\/api\/\d\/attachment\/content\/(\d+)/);
  if (m) return { attId: m[1], url: u.href, container: hint.container || null, filename: hint.filename || null };
  return null;
}

function imageRef(el) {
  const src = el.getAttribute('data-image-src') || el.getAttribute('src') || '';
  if (!src || src.startsWith('data:')) return null;
  if (el.classList.contains('emoticon') || /\/images\/icons\/|\/emoticons\/|\/s\/[^/]+\/_\/|\/images\/icons\//.test(src)) return null;
  const ref = fileRefFromUrl(src, {
    container: el.getAttribute('data-linked-resource-container-id') || null,
    filename: el.getAttribute('data-linked-resource-default-alias') || null,
  });
  if (ref) return ref;
  try { const u = new URL(src, origin + '/'); return { url: u.href, container: R.container, filename: safeDecode(u.pathname.split('/').pop() || 'image') }; }
  catch (_) { return null; }
}

function quoteBlock(text, label) {
  const body = text.trim().split('\n').map(l => '> ' + l).join('\n');
  return `\n\n> **${label}**\n${body}\n\n`;
}

function tableToMd(table, st) {
  let rows = Array.from(table.querySelectorAll(':scope > tbody > tr, :scope > thead > tr, :scope > tr'));
  if (!rows.length) return '';
  if (CFG.dropTableRows.length) {
    rows = rows.filter(tr => {
      const first = tr.children[0];
      if (!first) return true;
      const label = first.textContent.replace(/[*\s]+/g, ' ').trim().toLowerCase();
      return !CFG.dropTableRows.includes(label);
    });
    if (!rows.length) return '';
  }
  const grid = rows.map(tr =>
    Array.from(tr.children)
      .filter(c => c.tagName === 'TD' || c.tagName === 'TH')
      .map(c => toMd(c, { ...st, inTable: true })
        .replace(/\s*\n\s*/g, ' ')
        .replace(/\|/g, '\\|')
        .trim())
  );
  const width = Math.max(...grid.map(r => r.length));
  if (!width) return '';
  const norm = grid.map(r => { while (r.length < width) r.push(''); return r; });
  const hasTh = !!rows[0].querySelector('th');
  const head = hasTh ? norm[0] : new Array(width).fill('');
  const body = hasTh ? norm.slice(1) : norm;
  const lines = [
    '| ' + head.join(' | ') + ' |',
    '| ' + head.map(() => '---').join(' | ') + ' |',
    ...body.map(r => '| ' + r.join(' | ') + ' |'),
  ];
  return '\n\n' + lines.join('\n') + '\n\n';
}

function listToMd(el, st) {
  const ordered = el.tagName === 'OL';
  const items = Array.from(el.children).filter(c => c.tagName === 'LI');
  const indent = '  '.repeat(st.listDepth);
  const rendered = items.map((li, i) => {
    const marker = ordered ? `${i + 1}. ` : '- ';
    const inner = toMd(li, { ...st, listDepth: st.listDepth + 1 }).trim();
    if (!inner) return '';
    const [first, ...rest] = inner.split('\n');
    const tail = rest
      .map(l => (l.trim() ? (/^\s/.test(l) ? l : indent + '  ' + l.trim()) : ''))
      .join('\n');
    return indent + marker + first + (tail ? '\n' + tail : '');
  }).filter(Boolean).join('\n');
  const pad = st.listDepth ? '\n' : '\n\n';
  return pad + rendered + pad;
}

// CDATA inside HTML-parsed storage XML becomes a comment "[CDATA[...]]"
const cdataText = el => Array.from(el.childNodes)
  .map(n => (n.nodeType === 8 ? String(n.data).replace(/^\[CDATA\[/, '').replace(/\]\]$/, '') : n.textContent))
  .join('');

/** Confluence storage-format elements (only seen when the page is read as storage). */
function storageToMd(el, tl, st) {
  const kids = () => Array.from(el.childNodes).map(n => toMd(n, st)).join('');
  const child = name => el.getElementsByTagName(name)[0] || null;
  if (tl === 'ac:parameter' || tl.startsWith('ri:') || tl === 'ac:placeholder') return '';
  if (tl === 'ac:plain-text-body' || tl === 'ac:plain-text-link-body') return cdataText(el);
  if (tl === 'ac:image') {
    const att = child('ri:attachment');
    const ext = child('ri:url');
    if (att) {
      const filename = att.getAttribute('ri:filename') || 'image';
      const ref = { url: `${base}/download/attachments/${R.container}/${encodeURIComponent(filename)}`, container: R.container, filename };
      R.imgRefs.push({ ...ref, alt: filename });
      R.pageImages.push(filename);
      return `![${mdText(filename)}](pe-img://${R.imgRefs.length - 1}) `;
    }
    if (ext) { R.imgRefs.push({ external: ext.getAttribute('ri:value'), alt: '' }); return `![image](pe-img://${R.imgRefs.length - 1}) `; }
    return '';
  }
  if (tl === 'ac:link') {
    const page = child('ri:page');
    const att = child('ri:attachment');
    const body = child('ac:plain-text-link-body') || child('ac:link-body');
    const text = body ? mdText(body.tagName.toLowerCase() === 'ac:plain-text-link-body' ? cdataText(body) : body.textContent) : '';
    if (page) {
      const title = page.getAttribute('ri:content-title') || '';
      const space = page.getAttribute('ri:space-key') || R.space || '';
      R.titleLinks.push({ space, title, href: `${base}/display/${encodeURIComponent(space)}/${encodeURIComponent(title).replace(/%20/g, '+')}`, text: text || title });
      return `[${text || title}](pe-title://${R.titleLinks.length - 1})`;
    }
    if (att) {
      const filename = att.getAttribute('ri:filename') || 'file';
      R.fileRefs.push({ url: `${base}/download/attachments/${R.container}/${encodeURIComponent(filename)}`, container: R.container, filename });
      return `[${text || filename}](pe-file://${R.fileRefs.length - 1})`;
    }
    return text || kids();
  }
  if (tl === 'ac:structured-macro' || tl === 'ac:macro') {
    const name = el.getAttribute('ac:name') || '';
    const param = p => { const x = Array.from(el.getElementsByTagName('ac:parameter')).find(q => q.getAttribute('ac:name') === p); return x ? x.textContent.trim() : ''; };
    if (name === 'code' || name === 'noformat') {
      const b = child('ac:plain-text-body');
      return `\n\n\`\`\`${param('language')}\n${b ? cdataText(b).replace(/\n+$/, '') : ''}\n\`\`\`\n\n`;
    }
    if (name === 'jira') { const key = param('key'); if (key) { R.mentions.push(key); return key; } return ''; }
    if (name === 'status') return '`' + (param('title') || param('colour')) + '`';
    if (['info', 'note', 'warning', 'tip', 'panel'].includes(name)) {
      const b = child('ac:rich-text-body');
      return quoteBlock(b ? Array.from(b.childNodes).map(n => toMd(n, st)).join('') : '', name.toUpperCase());
    }
    if (name === 'drawio' || name === 'gliffy') {
      const dn = param('diagramName') || param('name');
      if (dn) { R.diagrams.push(dn); return `[diagram: ${dn}](pe-diagram://${R.diagrams.length - 1})`; }
      return '';
    }
    const b = child('ac:rich-text-body');
    return b ? Array.from(b.childNodes).map(n => toMd(n, st)).join('') : '';
  }
  if (tl === 'ac:inline-comment-marker') {
    const ref = el.getAttribute('ac:ref');
    const t = kids();
    if (!ref) return t;
    R.commentMarkers.push(ref);
    return `${t}[^pe-cm:${ref}]`;
  }
  if (tl === 'ac:task-list') return kids();
  if (tl === 'ac:task') {
    const status = (child('ac:task-status') || {}).textContent || '';
    const body = child('ac:task-body');
    return `\n- [${/complete/.test(status) ? 'x' : ' '}] ${body ? mdText(body.textContent) : ''}`;
  }
  if (tl === 'ac:task-status' || tl === 'ac:task-id') return '';
  return kids();
}

function toMd(node, st) {
  if (node.nodeType === 3) {
    return node.nodeValue.replace(B64_RUN, decodeDiagramBlob).replace(/\s+/g, ' ');
  }
  if (node.nodeType !== 1) return '';

  const el = node;
  if (shouldSkip(el)) return '';
  const tag = el.tagName;
  const tl = tag.toLowerCase();
  if (tl.startsWith('ac:') || tl.startsWith('ri:')) return storageToMd(el, tl, st);

  const kids = () => Array.from(el.childNodes).map(n => toMd(n, st)).join('');

  if (el.classList.contains('confluence-information-macro')) {
    const cls = Array.from(el.classList)
      .find(c => c.startsWith('confluence-information-macro-') && !c.endsWith('-icon') && !c.endsWith('-body'));
    const label = (cls || 'confluence-information-macro-note').split('-').pop().toUpperCase();
    const bodyEl = el.querySelector('.confluence-information-macro-body') || el;
    return quoteBlock(Array.from(bodyEl.childNodes).map(n => toMd(n, st)).join(''), label);
  }
  if (el.classList.contains('status-macro')) return '`' + el.textContent.trim() + '`';
  // Text an inline comment was made on: keep the text, mark the spot.
  if (el.classList.contains('inline-comment-marker')) {
    const ref = el.getAttribute('data-ref');
    const t = kids();
    if (!ref) return t;
    R.commentMarkers.push(ref);
    return `${t}[^pe-cm:${ref}]`;
  }
  if (el.classList.contains('jira-issue')) {
    const key = el.getAttribute('data-jira-key');
    if (key) { R.mentions.push(key); return key; }
    return el.textContent.replace(/\s+/g, ' ').trim();
  }

  switch (tag) {
    case 'BR':   return '\n';
    case 'HR':   return '\n\n---\n\n';
    case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': {
      const level = Number(tag[1]);
      const text = kids().replace(/\s+/g, ' ').trim();
      return text ? `\n\n${'#'.repeat(Math.min(level + 1, 6))} ${text}\n\n` : '';
    }
    case 'P': {
      const text = kids().trim();
      return text ? `\n\n${text}\n\n` : '';
    }
    case 'DIV': case 'SECTION': case 'ARTICLE': {
      const t = kids();
      return t.trim() ? `\n${t}\n` : '';
    }
    case 'UL': case 'OL':  return listToMd(el, st);
    case 'LI':             return kids();
    case 'TABLE':          return tableToMd(el, st);
    case 'PRE': {
      const params = el.getAttribute('data-syntaxhighlighter-params') || '';
      const brush = (params.match(/brush:\s*([a-z0-9#+_-]+)/i) || [])[1]
                 || ((el.className || '').match(/code-([a-z0-9#+_-]+)/i) || [])[1] || '';
      const lang = brush && brush !== 'plain' && brush !== 'text' ? brush : '';
      return `\n\n\`\`\`${lang}\n${el.textContent.replace(/\n+$/, '')}\n\`\`\`\n\n`;
    }
    case 'CODE': case 'TT': {
      const t = el.textContent.trim();
      return t ? '`' + t + '`' : '';
    }
    case 'BLOCKQUOTE':     return quoteBlock(kids(), 'QUOTE');
    case 'STRONG': case 'B': { const t = kids().trim(); return t ? `**${t}**` : ''; }
    case 'EM': case 'I':     { const t = kids().trim(); return t ? `*${t}*` : ''; }
    case 'DEL': case 'S': case 'STRIKE': { const t = kids().trim(); return t ? `~~${t}~~` : ''; }
    case 'IMG': {
      const alt = el.getAttribute('alt') || el.getAttribute('data-linked-resource-default-alias') || '';
      const w = Number(el.getAttribute('width') || 0);
      const h = Number(el.getAttribute('height') || 0);
      const ref = imageRef(el);
      if (!ref) return '';
      if (alt && (w === 0 || w > 120) && (h === 0 || h > 60)) R.pageImages.push(alt);
      R.imgRefs.push({ ...ref, alt });
      return `![${mdText(alt || ref.filename || 'image')}](pe-img://${R.imgRefs.length - 1}) `;
    }
    case 'TIME':  return el.getAttribute('datetime') || el.textContent.trim();
    case 'A': {
      // A thumbnail wrapped in a link to the full file: the image is enough.
      if (el.querySelector('img') && fileRefFromUrl(el.getAttribute('href') || '')) return kids();
      const text = kids().replace(/\s+/g, ' ').trim();
      const rtype = el.getAttribute('data-linked-resource-type');
      if (rtype === 'userinfo' || el.classList.contains('user-hover') || el.classList.contains('confluence-userlink')) return '@' + text.replace(/^@/, '');
      const href = el.getAttribute('href') || '';
      const local = href.startsWith('/') || href.startsWith(origin);
      const abs = href.startsWith('/') ? origin + href : href;

      // Files attached to this site (Confluence or Jira)
      if (local && rtype !== 'page') {
        const f = fileRefFromUrl(href, {
          container: el.getAttribute('data-linked-resource-container-id') || null,
          filename: el.getAttribute('data-linked-resource-default-alias') || null,
        });
        if (f && !f.external) {
          R.fileRefs.push(f);
          return `[${text || f.filename || 'file'}](pe-file://${R.fileRefs.length - 1})`;
        }
      }
      // Jira issues on this site
      const issueKey = SITE.kind !== 'jira' ? null
        : el.getAttribute('data-issue-key') || (local ? (href.match(new RegExp('/browse/' + KEY_RE.source, 'i')) || [])[1] : null);
      if (issueKey) {
        R.mentions.push(issueKey.toUpperCase());
        return `[${text || issueKey}](pe-issue://${issueKey.toUpperCase()})`;
      }
      // Confluence pages on this site
      const rid = el.getAttribute('data-linked-resource-id');
      let pid = null;
      if (SITE.kind === 'confluence') {
        if (rid && (!rtype || rtype === 'page')) pid = rid;
        if (!pid && local) pid = (href.match(/\/pages\/(\d+)/) || href.match(/pageId=(\d+)/) || [])[1] || null;
      }
      if (pid) return `[${text}](pe-page://${pid})`;
      const disp = local && SITE.kind === 'confluence' ? href.match(/\/display\/([^/?#]+)\/([^?#]*)/) : null;
      if (disp && (!rtype || rtype === 'page')) {
        const space = safeDecode(disp[1]);
        const title = safeDecode(disp[2].replace(/\+/g, ' '));
        if (title) {
          R.titleLinks.push({ space, title, href: abs, text });
          return `[${text}](pe-title://${R.titleLinks.length - 1})`;
        }
      }
      if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return text;
      if (/^https?:/i.test(abs)) R.externalLinks.push({ href: abs, text });
      return text ? `[${text}](${abs})` : '';
    }
    default:
      return kids();
  }
}

const JIRA_NOISE = /\s*-\s*Getting issue details\.\.\.\s*STATUS/g;
const parser = new DOMParser();

function renderMd(html, container, space) {
  R = newRenderState(container, space);
  const doc = parser.parseFromString(`<div id="__root">${html || ''}</div>`, 'text/html');
  const rootEl = doc.getElementById('__root');
  const markdown = toMd(rootEl, { listDepth: 0, inTable: false })
    .replace(JIRA_NOISE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const out = { markdown, rootEl, ...R };
  R = null;
  return out;
}

/** Direct page links in rendered HTML: id -> link text. */
function extractDirectPageIds(rootEl) {
  const ids = new Map();
  rootEl.querySelectorAll('a[href], a[data-linked-resource-id]').forEach(a => {
    const rtype = a.getAttribute('data-linked-resource-type');
    if (rtype && rtype !== 'page') return;
    let id = a.getAttribute('data-linked-resource-id');
    if (!id) {
      const href = a.getAttribute('href') || '';
      if (!href.startsWith('/') && !href.startsWith(origin)) return;
      id = (href.match(/\/pages\/(\d+)/) || href.match(/pageId=(\d+)/) || [])[1];
    }
    if (id && !ids.has(String(id))) ids.set(String(id), a.textContent.replace(/\s+/g, ' ').trim());
  });
  return ids;
}

/** A link that points at Confluence or Jira on ANOTHER site: recorded, not followed. */
function classifyCrossSite(href) {
  let u;
  try { u = new URL(href); } catch (_) { return null; }
  const p = u.pathname + u.search;
  const key = (p.match(new RegExp('/browse/' + KEY_RE.source, 'i')) || [])[1];
  if (key) return { kind: 'jira', key: key.toUpperCase(), site: u.origin, url: u.href };
  const pid = (p.match(/[?&]pageId=(\d+)/) || p.match(/\/pages\/(\d+)/) || [])[1];
  if (pid) return { kind: 'confluence', id: pid, site: u.origin, url: u.href };
  const disp = p.match(/\/display\/([^/?#]+)\/([^?#]+)/);
  if (disp) return { kind: 'confluence', space: safeDecode(disp[1]), title: safeDecode(disp[2].replace(/\+/g, ' ')), site: u.origin, url: u.href };
  return null;
}

// ─────────────────────────────────────────────────────────────────────────
// Shared state
// ─────────────────────────────────────────────────────────────────────────
const docs = new Map();             // 'c:<id>' | 'j:<KEY>' -> exported record
const unfollowed = new Map();       // key -> { reason, ... } (first reason wins)
const crossSite = new Map();        // url -> cross-site link
const warnings = [];
let failures = 0, oversized = 0, capHit = false, cancelled = false, titleCapHit = false;
const noteUnfollowed = (key, rec) => { if (!unfollowed.has(key)) unfollowed.set(key, rec); };
// keys and notes carry the site, so the same id on two sites never collides
const dkeyFor = (kind, site, id) => `${kind === 'jira' ? 'j' : 'c'}:${site.base}|${id}`;
const dkey = (kind, id) => dkeyFor(kind, SITE, id);
const uf = (id, rec) => noteUnfollowed(`${SITE.base}|${rec.kind}|${id}`, SITE.root ? rec : { ...rec, site: SITE.base });
const EXCLUDE_RE = [];
for (const p of CFG.excludeTitles || []) {
  try { EXCLUDE_RE.push(new RegExp(p, 'i')); }
  catch (e) { warn(`ignoring invalid title pattern "${p}": ${e.message}`); }
}

// zip contents
const zipFiles = [];
const usedPaths = new Set();
const fileCache = new Map();        // url -> file entry
let fileBytes = 0, totalCapHit = false;

const WIN_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
function safeName(name, max = 120) {
  let s = String(name || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim();
  s = s.replace(/[. ]+$/, '');
  const dot = s.lastIndexOf('.');
  const stem = dot > 0 ? s.slice(0, dot) : s;
  const ext = dot > 0 ? s.slice(dot) : '';
  let st = WIN_RESERVED.test(stem) ? '_' + stem : stem;
  if (st.length + ext.length > max) st = st.slice(0, Math.max(1, max - ext.length));
  return (st || 'file') + ext;
}
function uniquePath(p) {
  if (!usedPaths.has(p.toLowerCase())) { usedPaths.add(p.toLowerCase()); return p; }
  const dot = p.lastIndexOf('.');
  const slash = p.lastIndexOf('/');
  const stem = dot > slash ? p.slice(0, dot) : p;
  const ext = dot > slash ? p.slice(dot) : '';
  for (let i = 2; ; i++) {
    const c = `${stem}-${i}${ext}`;
    if (!usedPaths.has(c.toLowerCase())) { usedPaths.add(c.toLowerCase()); return c; }
  }
}

async function sha256(bytes) {
  if (!(window.crypto && crypto.subtle)) return null;   // not available on plain-http pages
  try {
    const h = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join('');
  } catch (_) { return null; }
}

async function downloadFile(ref, folderName) {
  const folder = SITE.root ? folderName : `${SITE.label}_${folderName}`;
  if (ref.external) return { url: ref.external, missing: 'other-site' };
  if (!ref.url) return { filename: ref.filename, missing: 'no-download-link' };
  if (fileCache.has(ref.url)) return fileCache.get(ref.url);
  const entry = { url: ref.url, filename: ref.filename || 'file' };
  if (totalCapHit || (CFG.maxTotalBytes && fileBytes >= CFG.maxTotalBytes)) {
    totalCapHit = true;
    entry.missing = 'total-size-cap';
  } else {
    try {
      const { bytes, type } = await request(ref.url, { binary: true });
      entry.file = uniquePath(`attachments/${safeName(folder, 60)}/${safeName(entry.filename)}`);
      entry.mediaType = type.split(';')[0];
      entry.size = bytes.length;
      entry.sha256 = await sha256(bytes);
      zipFiles.push({ path: entry.file, bytes });
      fileBytes += bytes.length;
    } catch (e) {
      if (e instanceof Cancelled) throw e;
      entry.missing = reasonOf(e);
      entry.detail = e.message;
    }
  }
  fileCache.set(ref.url, entry);
  return entry;
}

const relFile = e => `../${e.file.split('/').map(encodeURIComponent).join('/')}`;

// ─────────────────────────────────────────────────────────────────────────
// Confluence
// ─────────────────────────────────────────────────────────────────────────
const titleCache = new Map();
let resolutions = 0;
async function resolveTitle(space, title) {
  const key = `${base}|${space}|${title}`;
  if (titleCache.has(key)) return titleCache.get(key);
  if (!CFG.resolveTitleLinks) return null;
  if (resolutions >= CFG.maxResolutions) { titleCapHit = true; return undefined; }
  resolutions++;
  let id = null;
  try {
    const j = await request(capi(`/content?spaceKey=${encodeURIComponent(space)}&title=${encodeURIComponent(title)}&limit=1`));
    if (j.results && j.results.length) id = String(j.results[0].id);
  } catch (e) { if (e instanceof Cancelled) throw e; }
  titleCache.set(key, id);
  return id;
}

const PAGE_EXPAND = 'body.view,body.storage,version,space,ancestors,children.page,metadata.labels,history';

// Confluence Cloud may retire parts of REST v1: fall back to v2, then to the
// page that is open in this tab.
const spaceKeyCache = new Map();
async function fetchPageV2(id) {
  const p = await request(`${base}/api/v2/pages/${id}?body-format=storage`);
  let spaceKey = spaceKeyCache.get(p.spaceId);
  if (spaceKey === undefined) {
    try { spaceKey = (await request(`${base}/api/v2/spaces/${p.spaceId}`)).key; } catch (e) { if (e instanceof Cancelled) throw e; spaceKey = null; }
    spaceKeyCache.set(p.spaceId, spaceKey);
  }
  let children = [];
  try { children = (await request(`${base}/api/v2/pages/${id}/children?limit=250`)).results || []; } catch (e) { if (e instanceof Cancelled) throw e; }
  return {
    id: String(p.id), title: p.title, space: { key: spaceKey },
    version: { number: p.version && p.version.number, when: p.version && p.version.createdAt },
    body: { storage: { value: (p.body && p.body.storage && p.body.storage.value) || '' }, view: null },
    ancestors: p.parentId ? [{ id: p.parentId }] : [],
    children: { page: { results: children.map(c => ({ id: String(c.id), title: c.title })) } },
    _links: { base: (p._links && p._links.base) || base, webui: p._links && p._links.webui },
    _api: 'v2',
  };
}
function pageFromDom(id) {
  const main = document.querySelector('#main-content, .wiki-content, [data-testid="renderer-page"]');
  if (!main) return null;
  return {
    id: String(id), title: meta('ajs-page-title') || document.title.replace(/\s*-\s*Confluence.*$/, ''),
    space: { key: meta('ajs-space-key') || null },
    version: { number: Number(meta('ajs-page-version')) || null, when: null },
    body: { view: { value: main.innerHTML }, storage: { value: '' } },
    ancestors: [], children: { page: { results: [] } },
    _links: { webui: location.pathname + location.search },
    _api: 'page-in-tab',
  };
}
async function fetchConfluencePage(id, isRoot) {
  try {
    const raw = await request(capi(`/content/${id}?expand=${PAGE_EXPAND}`));
    raw._api = 'v1';
    return raw;
  } catch (e) {
    if (e instanceof Cancelled || e.status === 'login' || e.status === 401) throw e;
    if (e.status === 404 || e.status === 410 || e.status === 400 || e.status === 501) {
      try { return await fetchPageV2(id); }
      catch (e2) { if (e2 instanceof Cancelled || e2.status === 'login') throw e2; }
    }
    if (isRoot) {
      const dom = pageFromDom(id);
      if (dom) {
        warnings.push(`the REST API did not answer (${e.message}); exported the page as shown in the tab, without linked pages, comments or source`);
        warn('REST API not available, exporting the visible page only');
        return dom;
      }
    }
    throw e;
  }
}

function findIncludes(storageHtml, pageSpace) {
  if (!storageHtml) return [];
  const d = parser.parseFromString(`<div>${storageHtml}</div>`, 'text/html');
  const out = [];
  for (const m of Array.from(d.getElementsByTagName('ac:structured-macro'))) {
    const name = m.getAttribute('ac:name');
    if (name !== 'include' && name !== 'excerpt-include') continue;
    const ri = m.getElementsByTagName('ri:page')[0];
    if (!ri) continue;
    const title = ri.getAttribute('ri:content-title');
    if (title) out.push({ macro: name, title, space: ri.getAttribute('ri:space-key') || pageSpace });
  }
  return out;
}

async function fetchConfluenceAttachments(id) {
  const rows = await getAllResults(capi(`/content/${id}/child/attachment?limit=200&expand=version`));
  return rows.map(a => ({
    id: String(a.id),
    title: a.title,
    mediaType: (a.metadata && a.metadata.mediaType) || (a.extensions && a.extensions.mediaType) || '',
    size: (a.extensions && a.extensions.fileSize) || null,
    version: a.version ? a.version.number : null,
    download: a._links && a._links.download ? (a._links.base || base) + a._links.download : null,
  }));
}

function commentToMd(html, container, space) {
  const r = renderMd(html, container, space);
  return r.markdown
    .replace(/\(pe-title:\/\/(\d+)\)/g, (_, i) => `(${(r.titleLinks[Number(i)] || {}).href || ''})`)
    .replace(/!\[([^\]]*)\]\(pe-img:\/\/\d+\)/g, '[image: $1]')
    .replace(/\(pe-file:\/\/(\d+)\)/g, (_, i) => `(${(r.fileRefs[Number(i)] || {}).url || ''})`)
    .replace(/\[diagram: ([^\]]*)\]\(pe-diagram:\/\/\d+\)/g, '[diagram: $1]')
    .replace(/\(pe-page:\/\/(\d+)\)/g, (_, pid) => `(${base}/pages/viewpage.action?pageId=${pid})`)
    .replace(/\(pe-issue:\/\/([^)]+)\)/g, (_, k) => `(${base}/browse/${k})`)
    .replace(/\[\^pe-cm:[^\]]*\]/g, '');
}

async function fetchConfluenceComments(id, space) {
  const q = 'location=footer&location=inline&location=resolved&depth=all&limit=100';
  let rows;
  try {
    rows = await getAllResults(capi(`/content/${id}/child/comment?${q}` +
      '&expand=body.view,version,history,ancestors,extensions.inlineProperties,extensions.resolution'));
  } catch (e) {
    if (e instanceof Cancelled || e.status === 'login') throw e;
    rows = await getAllResults(capi(`/content/${id}/child/comment?depth=all&limit=100&expand=body.view,version,history,ancestors`));
  }
  return rows.map(c => {
    const anc = (c.ancestors || []).filter(a => a.type === 'comment');
    const ext = c.extensions || {};
    const html = (c.body && c.body.view && c.body.view.value) || '';
    return {
      id: String(c.id),
      parentId: anc.length ? String(anc[anc.length - 1].id) : null,
      location: ext.location || null,
      inlineSelection: (ext.inlineProperties && ext.inlineProperties.originalSelection) || null,
      markerRef: (ext.inlineProperties && ext.inlineProperties.markerRef) || null,
      resolution: (ext.resolution && ext.resolution.status) || null,
      author: (c.history && c.history.createdBy && c.history.createdBy.displayName) || null,
      created: (c.history && c.history.createdDate) || (c.version && c.version.when) || null,
      markdown: commentToMd(html, id, space),
      html,
    };
  });
}

// One queue for every site and kind. Item:
// { kind, site, id | key | (space, title), depth, via, from, fromSite, text, altSites }
let allowedSpaces = null;
const allowedProjects = new Set([KIND === 'jira' ? target.key.split('-')[0] : null, ...(CFG.extraProjects || [])]
  .filter(Boolean).map(x => String(x).toUpperCase()));
const itemId = it => (it.kind === 'jira' ? it.key : (it.id || `${it.space}|${it.title}`));
function enqueue(q, it, front = false) {
  if (!it.site) return;
  const id = itemId(it);
  if (docs.has(dkeyFor(it.kind, it.site, id))) return;
  if (q.some(x => x.kind === it.kind && x.site === it.site && itemId(x) === id)) return;
  if (front) q.unshift(it); else q.push(it);
}
const fromRef = id => (SITE.root ? { from: id } : { from: id, fromSite: SITE.base });

/** A link to Confluence or Jira: follow it on a connected site, or record why not. */
function routeCrossSite(url, fromId, depth, q, text) {
  const c = classifyCrossSite(url);
  if (!c) return;
  const to = siteFor(c.url, c.kind);
  if (to === SITE) return;                                  // same site: a normal link
  const idPart = c.kind === 'jira' ? { key: c.key } : (c.id ? { id: c.id } : { space: c.space, title: c.title });
  const idText = c.key || c.id || `${c.space}|${c.title}`;
  if (to) {
    if (!CFG.followLinks || depth >= CFG.depth) {
      noteUnfollowed(`${to.base}|${c.kind}|${idText}`, { kind: c.kind, ...idPart, site: to.base, url: c.url, text: text || null,
        ...fromRef(fromId), via: 'cross-site', reason: !CFG.followLinks ? 'links-off' : 'depth' });
      return;
    }
    enqueue(q, { kind: c.kind, site: to, ...idPart, depth: depth + 1, via: 'cross-site', ...fromRef(fromId), text: text || null });
    return;
  }
  const pend = pendingFor(c.url, c.kind);
  if (pend) {
    noteUnfollowed(`${pend.base}|${c.kind}|${idText}`, { kind: c.kind, ...idPart, site: pend.base, url: c.url, text: text || null,
      ...fromRef(fromId), via: 'cross-site', reason: 'site-access-not-granted' });
    return;
  }
  if (!crossSite.has(c.url)) crossSite.set(c.url, { ...c, text: text || null, ...fromRef(fromId) });
}

/** An issue key with no address (Jira macro in Confluence, key in a custom field). */
function routeIssueKey(key, fromId, depth, q, via) {
  const others = SITES.filter(x => x.kind === 'jira' && x !== SITE);
  const candidates = SITE.kind === 'jira' ? [SITE, ...others] : others;
  const enabled = via === 'field-key' ? CFG.followFieldKeys : CFG.followLinks;
  if (!candidates.length) {
    const k = 'jira:' + key;
    if (!crossSite.has(k)) crossSite.set(k, { kind: 'jira', key, site: null, ...fromRef(fromId), note: via === 'field-key' ? 'issue key in a field' : 'Jira issue macro' });
    return;
  }
  if (!enabled || depth >= CFG.depth) {
    if (via === 'field-key' && !enabled) return;            // off by default: listed in the issue, not as unfollowed
    noteUnfollowed(`${candidates[0].base}|jira|${key}`, { kind: 'jira', key, site: candidates[0].root ? undefined : candidates[0].base,
      ...fromRef(fromId), via, reason: !enabled ? 'links-off' : 'depth' });
    return;
  }
  enqueue(q, { kind: 'jira', site: candidates[0], altSites: candidates.slice(1), key, depth: depth + 1, via, ...fromRef(fromId) });
}

async function processConfluence(item, queue) {
  const { id, depth, via, from } = item;
  const isRoot = via === 'root';
  const isInclude = via === 'include';
  const raw = await fetchConfluencePage(id, isRoot);
  const spaceKey = raw.space && raw.space.key;
  if (SITE.root && allowedSpaces === null && CFG.sameSpaceOnly) {
    allowedSpaces = new Set([spaceKey, ...(CFG.extraSpaces || [])].filter(Boolean));
  }
  if (!isRoot && !isInclude && SITE.root && allowedSpaces && spaceKey && !allowedSpaces.has(spaceKey)) {
    log(`skip "${raw.title}" (space ${spaceKey} not in scope)`);
    uf(id, { kind: 'confluence', id, title: raw.title, space: spaceKey, from, via, reason: 'other-space' });
    return;
  }
  if (!isRoot && !isInclude && EXCLUDE_RE.some(re => re.test(raw.title))) {
    uf(id, { kind: 'confluence', id, title: raw.title, space: spaceKey, from, via, reason: 'excluded-title' });
    return;
  }

  const viewHtml = (raw.body && raw.body.view && raw.body.view.value) || '';
  const storage = (raw.body && raw.body.storage && raw.body.storage.value) || '';
  const r = renderMd(viewHtml || storage, id, spaceKey);
  let markdown = r.markdown;

  if (!isRoot && !isInclude && CFG.maxPageTokens && markdown.length / 4 > CFG.maxPageTokens) {
    log(`skip "${raw.title}" (~${Math.round(markdown.length / 4).toLocaleString()} tokens, over the size limit)`);
    oversized++;
    uf(id, { kind: 'confluence', id, title: raw.title, space: spaceKey, from, via, reason: 'too-large',
             detail: `~${Math.round(markdown.length / 4)} tokens` });
    return;
  }

  // Title-only links (Data Center): resolve when they will be followed
  const titleRefs = [];
  const resolvedIds = new Map();
  const seenKeys = new Set();
  for (const l of r.titleLinks) {
    const key = `${l.space}|${l.title}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    let rid = null, status = 'not-attempted';
    if (CFG.followLinks && depth < CFG.depth) {
      rid = await resolveTitle(l.space, l.title);
      status = rid ? 'resolved' : (rid === undefined ? 'title-lookup-cap' : 'title-not-found');
      if (rid) resolvedIds.set(rid, l.text || l.title);
    } else if (titleCache.get(`${base}|${key}`)) { rid = titleCache.get(`${base}|${key}`); status = 'resolved'; }
    titleRefs.push({ ...l, id: rid || null, status });
  }
  markdown = markdown.replace(/\(pe-title:\/\/(\d+)\)/g, (m, i) => {
    const l = r.titleLinks[Number(i)];
    if (!l) return '()';
    const rid = titleCache.get(`${base}|${l.space}|${l.title}`);
    return rid ? `(pe-page://${rid})` : `(${l.href})`;
  });

  // Included pages: content, not references
  const includes = CFG.followIncludes ? findIncludes(storage, spaceKey) : [];
  const includeIds = [];
  for (const inc of includes) {
    const iid = await resolveTitle(inc.space, inc.title);
    inc.id = iid || null;
    if (iid) includeIds.push(iid);
    else uf(`${inc.space}|${inc.title}`, { kind: 'confluence', title: inc.title, space: inc.space, from: id, via: 'include',
                                           reason: iid === undefined ? 'title-lookup-cap' : 'title-not-found' });
  }

  const linkMap = CFG.followLinks ? extractDirectPageIds(r.rootEl) : new Map();
  const childRows = (raw.children && raw.children.page && raw.children.page.results) || [];
  const childIds = childRows.map(c => String(c.id));
  const childTitles = Object.fromEntries(childRows.map(c => [String(c.id), c.title]));
  const ancestors = raw.ancestors || [];
  const webui = raw._links && raw._links.webui;
  const pageUrl = webui ? ((raw._links.base || base) + webui) : `${base}/pages/viewpage.action?pageId=${id}`;

  // Files
  let attachments = [];
  if (raw._api !== 'page-in-tab') {
    try { attachments = await fetchConfluenceAttachments(id); }
    catch (e) { if (e instanceof Cancelled) throw e; warn(`could not list the attachments of "${raw.title}": ${e.message}`); }
  }
  const images = [], files = [], diagramFiles = [], extraFiles = [];
  if (CFG.output === 'zip' && CFG.attachments !== 'none') {
    for (const ref of r.imgRefs) images.push({ ...(await downloadFile(ref, ref.container || id)), alt: ref.alt });
    for (const ref of r.fileRefs) files.push(await downloadFile(ref, ref.container || id));
    for (const name of r.diagrams) {
      const att = attachments.find(a => a.title === `${name}.png`)
               || attachments.find(a => a.title === name && /^image\//.test(a.mediaType));
      if (att && att.download) diagramFiles.push({ name, ...(await downloadFile({ url: att.download, filename: att.title }, id)) });
      else diagramFiles.push({ name, missing: 'no-preview-attachment' });
    }
    if (CFG.attachments === 'all') {
      for (const a of attachments) if (a.download) extraFiles.push(await downloadFile({ url: a.download, filename: a.title }, id));
    }
  }
  markdown = markdown
    .replace(/!\[([^\]]*)\]\(pe-img:\/\/(\d+)\)/g, (m, alt, i) => {
      const e = images[Number(i)];
      if (e && e.file) return `![${alt}](${relFile(e)})`;
      const ref = r.imgRefs[Number(i)] || {};
      return `[image: ${alt}${ref.url || ref.external ? ' — ' + (ref.url || ref.external) : ''}]`;
    })
    .replace(/\(pe-file:\/\/(\d+)\)/g, (m, i) => {
      const e = files[Number(i)];
      const ref = r.fileRefs[Number(i)] || {};
      return e && e.file ? `(${relFile(e)})` : `(${ref.url || ''})`;
    })
    .replace(/\[diagram: ([^\]]*)\]\(pe-diagram:\/\/(\d+)\)/g, (m, name, i) => {
      const d = diagramFiles[Number(i)];
      return d && d.file ? `![diagram: ${name}](${relFile(d)})` : `[diagram: ${name}]`;
    });

  let comments = [];
  if (CFG.output === 'zip' && CFG.includeComments && raw._api !== 'page-in-tab') {
    try { comments = await fetchConfluenceComments(id, spaceKey); }
    catch (e) { if (e instanceof Cancelled) throw e; warn(`could not read the comments of "${raw.title}": ${e.message}`); }
  }

  const refIds = [...new Set([...linkMap.keys(), ...resolvedIds.keys()])].filter(l => !childIds.includes(l) && l !== id);
  const jiraKeys = [...new Set(r.mentions)];

  docs.set(dkey('confluence', id), {
    kind: 'confluence', site: SITE, id, title: raw.title, space: spaceKey, url: pageUrl,
    version: raw.version ? raw.version.number : null,
    updated: raw.version ? raw.version.when : null,
    createdBy: raw.history && raw.history.createdBy ? raw.history.createdBy.displayName : null,
    parent: ancestors.length ? String(ancestors[ancestors.length - 1].id) : null,
    breadcrumbs: ancestors.map(a => a.title).filter(Boolean),
    depth, via, from, fromSite: item.fromSite || null, api: raw._api,
    labels: ((raw.metadata && raw.metadata.labels && raw.metadata.labels.results) || []).map(l => l.name),
    links: refIds,
    linkText: Object.fromEntries([...linkMap, ...resolvedIds]),
    children: childIds, childTitles, includes, titleRefs,
    externalLinks: r.externalLinks.filter(x => !siteFor(x.href, 'confluence') || siteFor(x.href, 'confluence') !== SITE), jiraKeys,
    images, files, diagramFiles, extraFiles, attachments, comments,
    imageNames: [...new Set(r.pageImages)],
    source: storage, viewHtml, markdown,
  });
  log(`[${docs.size}/${CFG.maxPages}] ${isInclude ? 'included' : 'depth ' + depth}${SITE.root ? '' : ' · ' + SITE.label} · ${raw.title}` +
      ` (${images.filter(i => i.file).length} images, ${comments.length} comments)`);

  for (const next of includeIds) enqueue(queue, { kind: 'confluence', site: SITE, id: next, depth, via: 'include', from: id }, true);
  if (depth < CFG.depth) {
    if (CFG.followChildren) for (const c of childIds) enqueue(queue, { kind: 'confluence', site: SITE, id: c, depth: depth + 1, via: 'child', from: id, text: childTitles[c] });
    for (const l of refIds) enqueue(queue, { kind: 'confluence', site: SITE, id: l, depth: depth + 1, via: 'link', from: id, text: linkMap.get(l) || resolvedIds.get(l) });
  }
  for (const x of r.externalLinks) routeCrossSite(x.href, id, depth, queue, x.text);
  for (const k of jiraKeys) routeIssueKey(k, id, depth, queue, 'jira-macro');
}

// Links seen on an exported page but not exported themselves
function sweepConfluence(p) {
  for (const cid of p.children) {
    if (!docs.has(dkey('confluence', cid))) uf(cid, { kind: 'confluence', id: cid, title: p.childTitles[cid] || null, from: p.id, via: 'child',
      reason: !CFG.followChildren ? 'children-off' : (p.depth >= CFG.depth ? 'depth' : 'page-cap') });
  }
  for (const lid of p.links) {
    if (!docs.has(dkey('confluence', lid))) uf(lid, { kind: 'confluence', id: lid, text: p.linkText[lid] || null, from: p.id, via: 'link',
      reason: p.depth >= CFG.depth ? 'depth' : 'page-cap' });
  }
  for (const t of p.titleRefs) {
    if (t.id && docs.has(dkey('confluence', t.id))) continue;
    uf(t.id || `${t.space}|${t.title}`, { kind: 'confluence', id: t.id, title: t.title, space: t.space, href: t.href, from: p.id, via: 'link',
      reason: t.status === 'not-attempted' ? (!CFG.followLinks ? 'links-off' : 'depth') : (t.status === 'resolved' ? 'page-cap' : t.status) });
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Jira
// ─────────────────────────────────────────────────────────────────────────
const SD_HEADERS = { 'X-ExperimentalApi': 'opt-in' };
const issueUrl = key => `${base}/browse/${key}`;

async function fetchIssue(key) {
  const expand = 'renderedFields,names,schema' + (CFG.includeHistory ? ',changelog' : '');
  return request(japi(`/issue/${encodeURIComponent(key)}?expand=${expand}&fields=*all`));
}

// Comments: the issue carries a first page; fetch the rest with rendered bodies.
async function fetchIssueComments(key, issue) {
  const plain = (issue.fields.comment && issue.fields.comment.comments) || [];
  const rendered = (issue.renderedFields && issue.renderedFields.comment && issue.renderedFields.comment.comments) || [];
  const total = (issue.fields.comment && issue.fields.comment.total) || plain.length;
  let list = plain.map((c, i) => ({ ...c, renderedBody: (rendered[i] && rendered[i].body) || null }));
  if (total > plain.length) {
    list = [];
    for (let startAt = 0; startAt < total && list.length < 5000;) {
      const j = await request(japi(`/issue/${encodeURIComponent(key)}/comment?expand=renderedBody&startAt=${startAt}&maxResults=100`));
      const page = j.comments || [];
      list.push(...page);
      if (!page.length) break;
      startAt += page.length;
    }
  }
  return list.map(c => ({
    id: String(c.id),
    author: (c.author && c.author.displayName) || null,
    created: c.created || null,
    updated: c.updated || null,
    visibility: c.visibility ? `${c.visibility.type}: ${c.visibility.value}` : null,
    markdown: c.renderedBody ? commentToMd(c.renderedBody, key) : (typeof c.body === 'string' ? c.body : ''),
    html: c.renderedBody || null,
    raw: typeof c.body === 'string' ? c.body : null,
  }));
}

/** Issue keys from a JQL query; handles Jira Cloud's newer search API. */
async function jqlKeys(jql, limit) {
  const out = [];
  try {
    for (let startAt = 0; out.length < limit;) {
      const j = await request(japi(`/search?jql=${encodeURIComponent(jql)}&fields=summary&maxResults=100&startAt=${startAt}`));
      const issues = j.issues || [];
      for (const i of issues) out.push({ key: i.key, summary: i.fields && i.fields.summary });
      startAt += issues.length;
      if (!issues.length || startAt >= (j.total || 0)) break;
    }
    return out;
  } catch (e) {
    if (e instanceof Cancelled || e.status === 'login') throw e;
    if (e.status === 410 || e.status === 404) {
      let token = null;
      do {
        const j = await request(`${base}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=summary&maxResults=100` +
          (token ? `&nextPageToken=${encodeURIComponent(token)}` : ''));
        for (const i of j.issues || []) out.push({ key: i.key, summary: i.fields && i.fields.summary });
        token = j.nextPageToken || null;
      } while (token && out.length < limit);
      return out;
    }
    if (e.status === 400) return null;   // e.g. this site has no "Epic Link" field
    throw e;
  }
}

/** A Service Desk portal request, shaped like an issue, for customers without agent access. */
async function fetchPortalRequest(key) {
  const r = await request(`${base}/rest/servicedeskapi/request/${encodeURIComponent(key)}?expand=requestType,status,participant`, { headers: SD_HEADERS });
  const fieldValues = r.requestFieldValues || [];
  const summary = (fieldValues.find(f => f.fieldId === 'summary') || {}).value || (r.requestType && r.requestType.name) || key;
  let comments = [];
  try {
    comments = (await getAllValues(`${base}/rest/servicedeskapi/request/${encodeURIComponent(key)}/comment?expand=renderedBody`, SD_HEADERS))
      .map(c => ({ id: String(c.id), author: c.author && c.author.displayName, created: c.created && c.created.iso8601,
                   visibility: c.public === false ? 'internal' : 'public',
                   markdown: c.renderedBody && c.renderedBody.html ? commentToMd(c.renderedBody.html, key) : (c.body || ''),
                   html: (c.renderedBody && c.renderedBody.html) || null, raw: c.body || null }));
  } catch (e) { if (e instanceof Cancelled) throw e; warn(`could not read the comments of ${key}: ${e.message}`); }
  let attachments = [];
  try {
    attachments = (await getAllValues(`${base}/rest/servicedeskapi/request/${encodeURIComponent(key)}/attachment`, SD_HEADERS))
      .map(a => ({ id: null, filename: a.filename, size: a.size, mimeType: a.mimeType, content: a._links && a._links.content }));
  } catch (e) { if (e instanceof Cancelled) throw e; warn(`could not list the attachments of ${key}: ${e.message}`); }
  return {
    portal: true, raw: r, key: r.issueKey || key, summary, fieldValues, comments, attachments,
    fields: {
      summary, status: { name: r.currentStatus && r.currentStatus.status },
      issuetype: { name: r.requestType && r.requestType.name },
      created: r.createdDate && r.createdDate.iso8601,
      reporter: r.reporter ? { displayName: r.reporter.displayName } : null,
      project: { key: String(r.issueKey || key).split('-')[0] },
    },
  };
}

// Field values for the details table
const SKIP_FIELDS = new Set(['comment', 'attachment', 'issuelinks', 'subtasks', 'description', 'environment', 'worklog',
  'timetracking', 'aggregatetimespent', 'aggregatetimeestimate', 'aggregatetimeoriginalestimate', 'aggregateprogress',
  'progress', 'workratio', 'watches', 'votes', 'lastViewed', 'thumbnail', 'summary', 'timeoriginalestimate',
  'timeestimate', 'timespent', 'issuerestriction', 'statuscategorychangedate']);
function fmtValue(v) {
  if (v === null || v === undefined || v === '') return '';
  if (Array.isArray(v)) return v.map(fmtValue).filter(Boolean).join(', ');
  if (typeof v === 'object') {
    if (v.displayName) return v.displayName;
    if (v.value !== undefined) return fmtValue(v.value) + (v.child ? ' / ' + fmtValue(v.child) : '');
    if (v.key && v.fields && v.fields.summary) return `${v.key} ${v.fields.summary}`;
    if (v.name) return String(v.name);
    if (v.key) return String(v.key);
    if (v.title) return String(v.title);
    return '';
  }
  const s = String(v);
  const sprint = s.match(/greenhopper.*?\bname=([^,\]]+)/);
  return sprint ? sprint[1] : s;
}
const cell = s => String(s).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();

async function processJira(item, queue) {
  const { key, depth, via, from } = item;
  const isRoot = via === 'root';
  if (!isRoot && SITE.root && CFG.sameProjectOnly && !allowedProjects.has(key.split('-')[0])) {
    uf(key, { kind: 'jira', key, from, via, reason: 'other-project' });
    return;
  }
  let issue = null, pr = null;
  try { issue = await fetchIssue(key); }
  catch (e) {
    if (e instanceof Cancelled || e.status === 'login') throw e;
    if (isRoot && (item.portal || e.status === 403 || e.status === 404 || e.status === 401)) {
      try { pr = await fetchPortalRequest(key); warn('no agent access to this issue, exported it as a portal request'); }
      catch (e2) { if (e2 instanceof Cancelled) throw e2; throw e; }
    } else throw e;
  }
  const f = issue ? issue.fields : pr.fields;
  const summary = f.summary || key;
  if (!isRoot && EXCLUDE_RE.some(re => re.test(summary))) {
    uf(key, { kind: 'jira', key, title: summary, from, via, reason: 'excluded-title' });
    return;
  }
  const names = (issue && issue.names) || {};
  const rf = (issue && issue.renderedFields) || {};

  // Text sections: description, environment, rich-text custom fields
  const sections = [];
  const renders = [];
  const addSection = (title, html, rawText) => {
    if (html) {
      const r = renderMd(html, key);
      renders.push(r);
      sections.push({ title, r, markdown: r.markdown });
    } else if (rawText) {
      sections.push({ title, markdown: String(rawText) });
    }
  };
  if (issue) {
    addSection('Description', rf.description, f.description);
    for (const [fid, html] of Object.entries(rf)) {
      if (['description', 'comment', 'environment', 'worklog', 'attachment'].includes(fid)) continue;
      if (typeof html !== 'string' || !html.trim() || typeof f[fid] !== 'string') continue;
      addSection(names[fid] || fid, html, f[fid]);
    }
    addSection('Environment', rf.environment, f.environment);
  } else {
    for (const fv of pr.fieldValues) {
      if (fv.fieldId === 'summary') continue;
      const html = fv.renderedValue && fv.renderedValue.html;
      if (html || (typeof fv.value === 'string' && fv.value.length > 80)) addSection(fv.label || fv.fieldId, html, fv.value);
    }
  }
  const richFieldIds = new Set(Object.keys(rf).filter(fid => typeof rf[fid] === 'string' && rf[fid].trim() && typeof f[fid] === 'string'));

  // Details table
  const details = [];
  if (issue) {
    for (const [fid, v] of Object.entries(f)) {
      if (SKIP_FIELDS.has(fid) || richFieldIds.has(fid)) continue;
      const s = fmtValue(v);
      if (s) details.push([names[fid] || fid, s, fid]);
    }
  } else {
    details.push(['Request type', fmtValue(f.issuetype)], ['Status', fmtValue(f.status)], ['Created', fmtValue(f.created)], ['Reporter', fmtValue(f.reporter)]);
    for (const fv of pr.fieldValues) {
      if (fv.fieldId === 'summary' || (fv.renderedValue && fv.renderedValue.html) || (typeof fv.value === 'string' && fv.value.length > 80)) continue;
      const s = fmtValue(fv.value);
      if (s) details.push([fv.label || fv.fieldId, s, fv.fieldId]);
    }
  }
  // Issue keys mentioned in custom fields (often links to another Jira)
  const mentioned = new Set();
  if (issue) {
    for (const [fid, v] of Object.entries(f)) {
      if (!fid.startsWith('customfield_') || v === null) continue;
      const txt = typeof v === 'string' ? v : JSON.stringify(v);
      for (const m of txt.matchAll(new RegExp('\\b' + KEY_RE.source + '\\b', 'g'))) if (m[1] !== key) mentioned.add(m[1]);
    }
  }

  // Relations
  const subtasks = ((f.subtasks) || []).map(s => ({ key: s.key, summary: s.fields && s.fields.summary, status: s.fields && s.fields.status && s.fields.status.name }));
  const children = new Map(subtasks.map(s => [s.key, s.summary]));
  const isEpic = /epic/i.test((f.issuetype && f.issuetype.name) || '') || (f.issuetype && f.issuetype.hierarchyLevel === 1);
  if (issue && CFG.followChildren && depth < CFG.depth) {
    const limit = CFG.maxPages;
    const viaParent = await jqlKeys(`parent = "${key}" ORDER BY key`, limit).catch(e => { if (e instanceof Cancelled) throw e; warn(`child search for ${key} failed: ${e.message}`); return null; });
    for (const c of viaParent || []) children.set(c.key, c.summary);
    if (isEpic) {
      const viaEpic = await jqlKeys(`"Epic Link" = "${key}" ORDER BY key`, limit).catch(e => { if (e instanceof Cancelled) throw e; return null; });
      for (const c of viaEpic || []) children.set(c.key, c.summary);
    }
  }
  const links = ((f.issuelinks) || []).map(l => {
    const other = l.outwardIssue || l.inwardIssue;
    return other ? {
      key: other.key, summary: other.fields && other.fields.summary,
      status: other.fields && other.fields.status && other.fields.status.name,
      relation: l.outwardIssue ? (l.type && l.type.outward) : (l.type && l.type.inward),
    } : null;
  }).filter(Boolean);
  const parent = f.parent ? { key: f.parent.key, summary: f.parent.fields && f.parent.fields.summary } : null;
  let remoteLinks = [];
  if (issue) {
    try {
      remoteLinks = (await request(japi(`/issue/${encodeURIComponent(key)}/remotelink`)) || []).map(rl => ({
        title: rl.object && rl.object.title, url: rl.object && rl.object.url,
        relationship: rl.relationship || null, application: rl.application && (rl.application.type || rl.application.name) || null,
      }));
    } catch (e) { if (e instanceof Cancelled) throw e; warn(`could not read the remote links of ${key}: ${e.message}`); }
  }

  // Comments
  let comments = [];
  if (CFG.includeComments) {
    if (pr) comments = pr.comments;
    else {
      try { comments = await fetchIssueComments(key, issue); }
      catch (e) { if (e instanceof Cancelled) throw e; warn(`could not read the comments of ${key}: ${e.message}`); }
    }
  }

  // Files: every file attached to the issue (unless 'none')
  const attList = issue
    ? ((f.attachment) || []).map(a => ({ id: String(a.id), filename: a.filename, size: a.size, mimeType: a.mimeType, created: a.created,
                                         author: a.author && a.author.displayName, content: a.content }))
    : pr.attachments;
  const byAttId = new Map(attList.filter(a => a.id).map(a => [a.id, a]));
  const fileEntries = new Map();     // attachment id or url -> entry
  const sizeLimit = SITE.origin === TAB_ORIGIN ? CFG.maxFileBytes : Math.min(CFG.maxFileBytes, CFG.maxCrossSiteFileBytes);
  const getAttachment = async a => {
    const k = a.id || a.content;
    if (fileEntries.has(k)) return fileEntries.get(k);
    let e;
    if (a.size && sizeLimit && a.size > sizeLimit) e = { filename: a.filename, missing: 'too-large', size: a.size };
    else {
      e = await downloadFile({ url: a.content, filename: a.filename }, key);
      if (e.missing === 'not-found' && a.id) {   // some sites serve files only from the REST path
        e = await downloadFile({ url: `${base}/rest/api/2/attachment/content/${a.id}`, filename: a.filename }, key);
      }
    }
    fileEntries.set(k, e);
    return e;
  };
  const downloadIssueFiles = CFG.output === 'zip' && CFG.attachments !== 'none';
  if (downloadIssueFiles) for (const a of attList) a.entry = await getAttachment(a);

  // Resolve placeholders inside every text section
  const resolveRef = async ref => {
    if (ref.external) return { missing: 'other-site', url: ref.external };
    const a = ref.attId ? byAttId.get(ref.attId) : attList.find(x => x.filename === ref.filename);
    if (a && downloadIssueFiles) return getAttachment(a);
    if (downloadIssueFiles && ref.url) return downloadFile(ref, key);
    return { url: (a && a.content) || ref.url, missing: CFG.attachments === 'none' ? 'files-off' : 'not-downloaded' };
  };
  const externalLinks = [];
  for (const s of sections) {
    if (!s.r) continue;
    const imgs = [];
    for (const ref of s.r.imgRefs) imgs.push(await resolveRef(ref));
    const fls = [];
    for (const ref of s.r.fileRefs) fls.push(await resolveRef(ref));
    s.markdown = s.markdown
      .replace(/!\[([^\]]*)\]\(pe-img:\/\/(\d+)\)/g, (m, alt, i) => { const e = imgs[Number(i)]; return e && e.file ? `![${alt}](${relFile(e)})` : `[image: ${alt}${e && e.url ? ' — ' + e.url : ''}]`; })
      .replace(/\(pe-file:\/\/(\d+)\)/g, (m, i) => { const e = fls[Number(i)]; return e && e.file ? `(${relFile(e)})` : `(${(e && e.url) || ''})`; })
      .replace(/\[diagram: ([^\]]*)\]\(pe-diagram:\/\/\d+\)/g, '[diagram: $1]')
      .replace(/\(pe-title:\/\/(\d+)\)/g, (m, i) => `(${(s.r.titleLinks[Number(i)] || {}).href || ''})`)
      .replace(/\(pe-page:\/\/(\d+)\)/g, (m, pid) => `(${base}/pages/viewpage.action?pageId=${pid})`);
    externalLinks.push(...s.r.externalLinks);
  }
  const textMentions = new Set(renders.flatMap(r => r.mentions).filter(k => k !== key));

  const rec = {
    kind: 'jira', site: SITE, key, id: issue ? String(issue.id) : null, title: summary, url: issueUrl(key),
    type: fmtValue(f.issuetype), status: fmtValue(f.status), priority: fmtValue(f.priority),
    project: f.project ? f.project.key : key.split('-')[0],
    created: f.created || null, updated: f.updated || null, resolution: fmtValue(f.resolution),
    assignee: fmtValue(f.assignee), reporter: fmtValue(f.reporter),
    labels: f.labels || [], components: (f.components || []).map(c => c.name), fixVersions: (f.fixVersions || []).map(v => v.name),
    depth, via, from, fromSite: item.fromSite || null, portal: !!pr,
    parent, subtasks, children: [...children].map(([k, s]) => ({ key: k, summary: s })),
    links, remoteLinks, mentionedKeys: [...mentioned], textMentions: [...textMentions],
    details, sections, comments,
    attachments: attList.map(a => ({ id: a.id, filename: a.filename, size: a.size, mimeType: a.mimeType, created: a.created, author: a.author,
                                     file: a.entry && a.entry.file, missing: a.entry ? a.entry.missing : (CFG.attachments === 'none' ? 'files-off' : null) })),
    history: issue && issue.changelog ? issue.changelog.histories || [] : [],
    raw: issue || pr.raw,
  };
  docs.set(dkey('jira', key), rec);
  log(`[${docs.size}/${CFG.maxPages}] depth ${depth}${SITE.root ? '' : ' · ' + SITE.label} · ${key} ${summary}` +
      ` (${rec.attachments.filter(a => a.file).length} files, ${comments.length} comments)`);

  if (depth < CFG.depth) {
    const push = (k, how, text) => { if (k && k !== key) enqueue(queue, { kind: 'jira', site: SITE, key: k, depth: depth + 1, via: how, from: key, text }); };
    if (CFG.followChildren) for (const [k, s] of children) push(k, 'child', s);
    if (CFG.followLinks) {
      if (parent) push(parent.key, 'parent', parent.summary);
      for (const l of links) push(l.key, 'link', l.summary);
      for (const k of textMentions) push(k, 'mention', null);
    }
  }
  for (const rl of remoteLinks) if (rl.url) routeCrossSite(rl.url, key, depth, queue, rl.title);
  for (const x of externalLinks) routeCrossSite(x.href, key, depth, queue, x.text);
  for (const k of mentioned) routeIssueKey(k, key, depth, queue, 'field-key');
}

function sweepJira(r) {
  const reasonFor = how => (how === 'child' ? (!CFG.followChildren ? 'children-off' : (r.depth >= CFG.depth ? 'depth' : 'page-cap'))
                                            : (!CFG.followLinks ? 'links-off' : (r.depth >= CFG.depth ? 'depth' : 'page-cap')));
  for (const c of r.subtasks.concat(r.children)) if (!docs.has(dkey('jira', c.key))) uf(c.key, { kind: 'jira', key: c.key, title: c.summary, from: r.key, via: 'child', reason: reasonFor('child') });
  for (const l of r.links) if (!docs.has(dkey('jira', l.key))) uf(l.key, { kind: 'jira', key: l.key, title: l.summary, relation: l.relation, from: r.key, via: 'link', reason: reasonFor('link') });
  if (r.parent && !docs.has(dkey('jira', r.parent.key))) uf(r.parent.key, { kind: 'jira', key: r.parent.key, title: r.parent.summary, from: r.key, via: 'parent', reason: reasonFor('link') });
  for (const k of r.textMentions) if (!docs.has(dkey('jira', k))) uf(k, { kind: 'jira', key: k, from: r.key, via: 'mention', reason: reasonFor('link') });
}

async function crawl(rootItem) {
  const queue = [rootItem];
  while (queue.length) {
    if (isCancelled() && docs.size) { cancelled = true; break; }
    if (docs.size >= CFG.maxPages) { capHit = true; break; }
    const item = queue.shift();
    useSite(item.site);
    const refInfo = { from: item.from, ...(item.fromSite ? { fromSite: item.fromSite } : {}), via: item.via, text: item.text || null };
    try {
      if (deadSites.has(SITE.base)) {
        uf(itemId(item), { kind: item.kind, ...(item.kind === 'jira' ? { key: item.key } : { id: item.id, title: item.title }), ...refInfo, reason: 'login-needed' });
        continue;
      }
      if (item.kind === 'confluence' && !item.id && item.title) {
        const rid = await resolveTitle(item.space, item.title);
        if (!rid) {
          uf(itemId(item), { kind: 'confluence', title: item.title, space: item.space, ...refInfo, reason: rid === undefined ? 'title-lookup-cap' : 'title-not-found' });
          continue;
        }
        item.id = rid;
      }
      if (docs.has(dkey(item.kind, itemId(item)))) continue;
      if (item.kind === 'jira') await processJira(item, queue);
      else await processConfluence(item, queue);
    } catch (e) {
      if (e instanceof Cancelled) { cancelled = true; break; }
      if (item.via === 'root' || (e.status === 'login' && SITE.root)) throw e;
      if (item.kind === 'jira' && (e.status === 403 || e.status === 404) && item.altSites && item.altSites.length) {
        enqueue(queue, { ...item, site: item.altSites[0], altSites: item.altSites.slice(1) }, true);
        continue;
      }
      if (e.status === 'login' || e.status === 'site-access') {
        deadSites.add(SITE.base);
        warn(e.status === 'login'
          ? `not logged in to ${SITE.base}: open it in this browser and log in to include its ${SITE.kind === 'jira' ? 'issues' : 'pages'}`
          : `${SITE.base}: ${e.message}`);
      } else {
        failures++;
        warn(`skipped ${item.kind === 'jira' ? 'issue' : 'page'} ${itemId(item)}${SITE.root ? '' : ' on ' + SITE.label}: ${e.message}`);
      }
      uf(itemId(item), { kind: item.kind, ...(item.kind === 'jira' ? { key: item.key } : { id: item.id }), ...refInfo, reason: reasonOf(e), detail: e.message });
    }
    await sleep(CFG.delayMs);
  }
  for (const q of queue) {
    useSite(q.site);
    uf(itemId(q), { kind: q.kind, ...(q.kind === 'jira' ? { key: q.key } : { id: q.id, title: q.title }), from: q.from, via: q.via,
                    text: q.text || null, reason: cancelled ? 'cancelled' : 'page-cap' });
  }
  for (const rec of [...docs.values()]) {
    useSite(rec.site);
    if (rec.kind === 'confluence') sweepConfluence(rec); else sweepJira(rec);
  }
  // notes about items that were exported after all (reached another way)
  for (const [k, u] of [...unfollowed]) {
    const id = u.kind === 'jira' ? u.key : u.id;
    if (id && docs.has(dkeyFor(u.kind, { base: u.site || ROOT_SITE.base }, id))) unfollowed.delete(k);
  }
  useSite(ROOT_SITE);
}

// ─────────────────────────────────────────────────────────────────────────
// Run
// ─────────────────────────────────────────────────────────────────────────
log(`v${VERSION} · ${KIND === 'jira' ? 'Jira issue ' + target.key : 'Confluence page ' + target.id} · depth ${CFG.depth} · up to ${CFG.maxPages} items`);
const startedAt = Date.now();
if (SITES.length > 1) log(`also reading: ${SITES.filter(x => !x.root).map(x => x.kind + ' ' + x.base).join(', ')}`);
if (PENDING_SITES.length) log(`not allowed yet (links listed only): ${PENDING_SITES.map(x => x.base).join(', ')}`);
try {
  await crawl(KIND === 'jira'
    ? { kind: 'jira', site: ROOT_SITE, key: target.key, portal: target.portal, depth: 0, via: 'root', from: null }
    : { kind: 'confluence', site: ROOT_SITE, id: target.id, depth: 0, via: 'root', from: null });
} catch (e) {
  if (e instanceof Cancelled) cancelled = true;
  else if (e.status === 'login' || e.status === 401) {
    fail(`Your ${KIND === 'jira' ? 'Jira' : 'Confluence'} session has expired or was not accepted (${e.message}). Reload the page, log in, and try again.`);
    return;
  } else if (e.status === 403 || e.status === 404) {
    fail(`Could not open this ${KIND === 'jira' ? 'issue' : 'page'} through the API (${e.message}). Check that you can see it, then reload and try again.`);
    return;
  } else if (e.status === 0) {
    fail(`The server could not be reached (${e.message}). Check your connection or VPN and try again.`);
    return;
  } else throw e;
}
if (!docs.size) {
  fail(cancelled ? 'Cancelled before anything was exported.' : 'Nothing was exported.');
  return;
}

// ─────────────────────────────────────────────────────────────────────────
// Output
// ─────────────────────────────────────────────────────────────────────────
const num = n => Number(n || 0).toLocaleString('en-US');
const pad2 = n => String(n).padStart(2, '0');
const now = new Date();
const stampIso = now.toISOString();
const stampLocal = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}_${pad2(now.getHours())}${pad2(now.getMinutes())}`;

// Readable, short, safe on every OS: Title-Words_<id>_<date>_<time>
function titleSlug(t, max = 40) {
  const words = String(t || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  let out = '';
  for (const w of words) {
    const next = out ? `${out}-${w}` : w;
    if (next.length > max) break;
    out = next;
  }
  return out || (words[0] || '').slice(0, max) || 'export';
}
const slug = (t, limit = 50) =>
  String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, limit).replace(/-+$/, '') || 'untitled';

const items = [...docs.values()];
const root = items.find(d => d.via === 'root') || items[0];
const rootLabel = root.kind === 'jira' ? `${root.key}_${titleSlug(root.title, 40)}` : `${titleSlug(root.title, 40)}_${root.id}`;
const exportName = `${rootLabel}_${stampLocal}`;

if (capHit) {
  warnings.push(`stopped at the ${CFG.maxPages}-item limit; more linked items were waiting (listed as page-cap in "unfollowed")`);
  warn(`stopped at the ${CFG.maxPages}-item limit. Lower the depth rather than raising the limit.`);
}
if (cancelled) warnings.push('cancelled by the user: this export is incomplete');
if (titleCapHit) warnings.push(`title lookup limit (${CFG.maxResolutions}) reached; some links stayed as URLs`);
if (totalCapHit) warnings.push(`total file size limit (${Math.round(CFG.maxTotalBytes / 1048576)} MB) reached; later files were not downloaded`);
if (oversized) warnings.push(`${oversized} linked page(s) skipped as too large`);

// Items from connected sites get the site name in their file names
for (const d of items) {
  const pre = d.site.root ? '' : `${d.site.label}_`;
  d.fileKey = d.kind === 'jira' ? `${pre}${safeName(d.key)}` : `${pre}${d.id}`;
  d.stem = `${d.fileKey}-${slug(d.title, 50)}`;
  d.path = uniquePath(d.kind === 'jira' ? `issues/${d.stem}.md` : `pages/${d.stem}.md`);
}
const byPage = new Map(items.filter(d => d.kind === 'confluence').map(d => [`${d.site.base}|${d.id}`, d]));
const byIssue = new Map(items.filter(d => d.kind === 'jira').map(d => [`${d.site.base}|${d.key}`, d]));
const docPath = d => d.path;
const enc_ = p => p.split('/').map(encodeURIComponent).join('/');

// Links between exported items become relative; others keep their address.
function relLinks(md, d) {
  const b = d.site.base;
  return String(md)
    .replace(/\(pe-page:\/\/(\d+)\)/g, (_, pid) => byPage.has(`${b}|${pid}`) ? `(../${enc_(byPage.get(`${b}|${pid}`).path)})` : `(${b}/pages/viewpage.action?pageId=${pid})`)
    .replace(/\(pe-issue:\/\/([^)]+)\)/g, (_, k) => byIssue.has(`${b}|${k}`) ? `(../${enc_(byIssue.get(`${b}|${k}`).path)})` : `(${b}/browse/${k})`)
    .replace(/\]\((https?:\/\/[^)\s]+)\)/g, (m, url) => {
      // a plain link to an item that is also in this export (often across sites)
      const c = classifyCrossSite(url);
      if (!c) return m;
      const site = siteFor(c.url, c.kind);
      if (!site) return m;
      let hit = null;
      if (c.kind === 'jira') hit = byIssue.get(`${site.base}|${c.key}`);
      else if (c.id) hit = byPage.get(`${site.base}|${c.id}`);
      else hit = items.find(x => x.kind === 'confluence' && x.site === site && x.title === c.title && (!c.space || x.space === c.space));
      return hit ? `](../${enc_(hit.path)})` : m;
    });
}
const issueLink = (k, d) => {
  const hit = byIssue.get(`${d.site.base}|${k}`);
  return hit ? `[${k}](../${enc_(hit.path)})` : `[${k}](${d.site.base}/browse/${k})`;
};
const y = v => (v === null || v === undefined || v === '' ? '""' : JSON.stringify(v));

function confluenceMarkdown(p) {
  const front = [
    '---',
    `type: confluence-page`,
    `title: ${y(p.title)}`,
    `id: ${y(p.id)}`,
    `space: ${y(p.space)}`,
    `url: ${y(p.url)}`,
    `site: ${y(p.site.base)}`,
    `version: ${p.version ?? '""'}`,
    `updated: ${y(p.updated)}`,
    `labels: ${JSON.stringify(p.labels || [])}`,
    `depth: ${p.depth}`,
    `via: ${p.via}`,
    `exported_at: ${y(stampIso)}`,
    '---', '',
  ];
  const out = [...front, `# ${p.title}`, ''];
  if (p.breadcrumbs.length) out.push(`*${p.breadcrumbs.join(' › ')}*`, '');

  // Inline comments: a footnote mark [^cN] right after the commented text,
  // numbered in reading order, with the thread as the footnote.
  const byRef = new Map(p.comments.filter(c => c.markerRef && !c.parentId).map(c => [c.markerRef, c]));
  const labels = new Map();
  let body = relLinks(p.markdown, p).replace(/\[\^pe-cm:([^\]]*)\]/g, (m, ref) => {
    const c = byRef.get(ref);
    if (!c) return '';
    if (!labels.has(ref)) labels.set(ref, `c${labels.size + 1}`);
    c.footnote = labels.get(ref);
    return `[^${labels.get(ref)}]`;
  });
  // the same marker can wrap several text runs: keep the mark on the last one only
  body = body.replace(/\[\^(c\d+)\](?=([\s\S]*?)\[\^\1\])/g, (m, l, between) => (between.length < 300 ? '' : m));
  out.push(body, '');

  const anchoredIds = new Set();
  const thread = root => {
    const all = [root];
    for (let i = 0; i < all.length; i++) for (const c of p.comments) if (c.parentId === all[i].id) all.push(c);
    return all;
  };
  const oneLine = c => {
    const head = [c.author || 'unknown', c.created ? String(c.created).slice(0, 16).replace('T', ' ') : ''].filter(Boolean).join(' · ');
    return `**${head}**: ${String(relLinks(c.markdown || '', p)).replace(/\s*\n+\s*/g, ' ').trim()}`;
  };
  const notes = [];
  for (const [ref, label] of labels) {
    const root = byRef.get(ref);
    const t = thread(root);
    t.forEach(c => anchoredIds.add(c.id));
    const state = root.resolution ? ` (${root.resolution})` : '';
    notes.push(`[^${label}]: Inline comment${state} on "${mdText(root.inlineSelection || '')}". ` +
               t.map((c, i) => (i ? '↳ ' : '') + oneLine(c)).join(' '));
  }
  const rest = p.comments.filter(c => !anchoredIds.has(c.id));
  if (rest.length) out.push('', '---', '', `## Comments (${rest.length})`, '', ...commentLines(rest, p));
  if (notes.length) out.push('', '---', '', `## Inline comments (${notes.length})`, '', ...notes.flatMap(n => [n, '']));
  return out.join('\n') + '\n';
}

function commentLines(comments, doc) {
  const byParent = new Map();
  for (const c of comments) {
    const k = c.parentId || '';
    if (!byParent.has(k)) byParent.set(k, []);
    byParent.get(k).push(c);
  }
  const lines = [];
  const emit = (c, level) => {
    const ind = '  '.repeat(level);
    const head = [c.author || 'unknown', c.created ? String(c.created).slice(0, 16).replace('T', ' ') : '',
                  c.location === 'inline' ? 'inline' : '', c.resolution ? c.resolution : '', c.visibility || ''].filter(Boolean).join(' · ');
    lines.push(`${ind}- **${head}**` + (c.inlineSelection ? ` — on "${mdText(c.inlineSelection)}"` : ''));
    for (const l of String(relLinks(c.markdown || '', doc)).split('\n')) if (l.trim()) lines.push(`${ind}  ${l}`);
    for (const r of byParent.get(c.id) || []) emit(r, level + 1);
  };
  const ids = new Set(comments.map(c => c.id));
  for (const c of comments) if (!c.parentId || !ids.has(c.parentId)) emit(c, 0);
  return lines;
}

function demoteHeadings(md) {
  let fence = false;
  return md.split('\n').map(l => {
    if (/^\s*```/.test(l)) fence = !fence;
    return !fence && /^#{1,5} /.test(l) ? '#' + l : l;
  }).join('\n');
}

function jiraMarkdown(r) {
  const out = [
    '---',
    `type: jira-issue`,
    `key: ${y(r.key)}`,
    `title: ${y(r.title)}`,
    `issue_type: ${y(r.type)}`,
    `status: ${y(r.status)}`,
    `priority: ${y(r.priority)}`,
    `project: ${y(r.project)}`,
    `url: ${y(r.url)}`,
    `site: ${y(r.site.base)}`,
    `created: ${y(r.created)}`,
    `updated: ${y(r.updated)}`,
    `labels: ${JSON.stringify(r.labels)}`,
    `components: ${JSON.stringify(r.components)}`,
    `depth: ${r.depth}`,
    `via: ${r.via}`,
    `exported_at: ${y(stampIso)}`,
    '---', '',
    `# ${r.key}: ${r.title}`, '',
  ];
  if (r.parent) out.push(`Parent: ${issueLink(r.parent.key, r)}${r.parent.summary ? ' ' + r.parent.summary : ''}`, '');
  if (r.details.length) {
    out.push('## Details', '', '| Field | Value |', '| --- | --- |');
    for (const [name, val] of r.details) out.push(`| ${cell(name)} | ${cell(val)} |`);
    out.push('');
  }
  for (const s of r.sections) out.push(`## ${s.title}`, '', demoteHeadings(relLinks(s.markdown, r)), '');
  const kids = r.children.length ? r.children : r.subtasks;
  if (kids.length) {
    out.push('## Child issues', '');
    for (const c of kids) out.push(`- ${issueLink(c.key, r)} ${c.summary || ''}`);
    out.push('');
  }
  if (r.links.length) {
    out.push('## Linked issues', '');
    for (const l of r.links) out.push(`- ${l.relation || 'relates to'} ${issueLink(l.key, r)} ${l.summary || ''}${l.status ? ' (' + l.status + ')' : ''}`);
    out.push('');
  }
  if (r.remoteLinks.length) {
    out.push('## Web links', '');
    for (const l of r.remoteLinks) out.push(relLinks(`- ${l.relationship ? l.relationship + ': ' : ''}[${mdText(l.title || l.url)}](${l.url})`, r));
    out.push('');
  }
  if (r.mentionedKeys.length) out.push('## Issue keys in other fields', '', r.mentionedKeys.join(', '), '');
  if (r.attachments.length) {
    out.push('## Attachments', '');
    for (const a of r.attachments) {
      out.push(a.file ? `- [${mdText(a.filename)}](../${a.file.split('/').map(encodeURIComponent).join('/')})` : `- ${mdText(a.filename)} (not included: ${a.missing || 'not downloaded'})`);
    }
    out.push('');
  }
  if (r.comments.length) out.push(`## Comments (${r.comments.length})`, '', ...commentLines(r.comments, r), '');
  if (r.history.length) {
    out.push('## History', '');
    for (const h of r.history) {
      for (const it of h.items || []) {
        out.push(`- ${String(h.created || '').slice(0, 16).replace('T', ' ')} ${(h.author && h.author.displayName) || ''}: ${it.field} ${cell(it.fromString || '')} → ${cell(it.toString || '')}`);
      }
    }
    out.push('');
  }
  return out.join('\n') + '\n';
}

const SUMMARY_SKIP = ['#', '>', '|', '```', '---', '- ', '* ', '[image', '![', '[diagram'];
function firstSentence(body, limit = 170) {
  for (const raw of String(body || '').split('\n')) {
    const line = raw.trim();
    if (!line || SUMMARY_SKIP.some(p => line.startsWith(p))) continue;
    const clean = line.replace(/\[\^[^\]]*\]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`_]/g, '').replace(/\s+/g, ' ').trim();
    if (clean.length < 20) continue;
    return clean.length > limit ? clean.slice(0, limit - 1).trimEnd() + '…' : clean;
  }
  return '';
}

async function downloadBlob(name, blob) {
  if (TEST) { (window.__CONFLUENCE_EXPORT_RESULT__ = window.__CONFLUENCE_EXPORT_RESULT__ || []).push({ name, blob }); return; }
  const a = document.createElement('a');
  const href = URL.createObjectURL(blob);
  a.href = href;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
  await sleep(250);
}

// ── minimal ZIP writer (deflate when the browser has CompressionStream) ──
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
async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  } catch (_) { return null; }
}
// Already-compressed formats are stored as they are.
const STORE_ONLY = /\.(png|jpe?g|gif|webp|zip|gz|7z|rar|xlsx|docx|pptx|pdf|mp4|mp3|mov)$/i;
async function buildZip(entries) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const e of entries) {
    const name = enc.encode(e.path);
    const crc = crc32(e.bytes);
    let data = e.bytes, method = 0;
    if (!STORE_ONLY.test(e.path) && e.bytes.length > 64) {
      const z = await deflateRaw(e.bytes);
      if (z && z.length < e.bytes.length) { data = z; method = 8; }
    }
    if (offset + 30 + name.length + data.length > 0xFFFFFFFF) throw new Error('the export is larger than 4 GB; lower the depth or the file limits');
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, method, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, e.bytes.length, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true); ch.setUint16(12, dosTime, true);
    ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true);
    ch.setUint32(24, e.bytes.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  if (entries.length > 0xFFFF) throw new Error('too many files for one zip; lower the depth');
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

const counts = {
  pages: items.filter(d => d.kind === 'confluence').length,
  issues: items.filter(d => d.kind === 'jira').length,
  files: [...fileCache.values()].filter(e => e.file).length,
  filesMissing: [...fileCache.values()].filter(e => e.missing).length,
  fileBytes,
  comments: items.reduce((s, d) => s + d.comments.length, 0),
  unfollowed: unfollowed.size,
  crossSiteLinks: crossSite.size,
  failures,
  requests: requestCount,
  seconds: Math.round((Date.now() - startedAt) / 1000),
};

if (CFG.output === 'bundle') {
  const header = { base, root: root.id || root.key, rootTitle: root.title, generated: stampIso, pages: items.length, kind: KIND };
  const parts = [`<!--CONFLUENCE-BUNDLE ${JSON.stringify(header)}-->`, ''];
  for (const d of items) {
    const md = d.kind === 'jira' ? jiraMarkdown(d).replace(/^---[\s\S]*?---\n\n/, '') : relLinks(d.markdown, d).replace(/\[\^pe-cm:[^\]]*\]/g, '');
    const metaRec = d.kind === 'jira'
      ? { id: d.key, title: `${d.key}: ${d.title}`, url: d.url, updated: d.updated, depth: d.depth, links: d.links.map(l => l.key), children: d.children.map(c => c.key), images: [] }
      : { id: d.id, title: d.title, space: d.space, url: d.url, version: d.version, updated: d.updated, parent: d.parent, depth: d.depth, links: d.links, children: d.children, images: d.imageNames };
    parts.push(`<!--CONFLUENCE-PAGE ${JSON.stringify(metaRec)}-->`);
    parts.push(d.kind === 'jira' ? md : `# ${d.title}\n\n${md}`, '');
  }
  const bundle = parts.join('\n');
  window.__CONFLUENCE_BUNDLE__ = bundle;
  const name = `${exportName}.${CFG.extension || 'txt'}`;
  await downloadBlob(name, new Blob([bundle], { type: 'text/plain;charset=utf-8' }));
  log(`done: ${items.length} items, ${num(bundle.length)} characters → ${name}`);
  report('done', { file: name, counts, warnings });
  return;
}

/**
 * Read the final Markdown of one document and record:
 *  - outline: every heading with its GitHub-style anchor (#field-rules)
 *  - references: every image / file link into attachments/, with the section
 *    it sits in (heading path + anchor), nearby text, and its position
 *  - footnotes: where each inline comment mark [^cN] sits
 */
function ghSlug(text) {
  return String(text).toLowerCase()
    .replace(/\[\^[^\]]*\]/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim().replace(/\s/g, '-');
}
const plainText = s => String(s)
  .replace(/\[\^[^\]]*\]/g, '')
  .replace(/!\[([^\]]*)\]\([^)]*\)/g, '[$1]')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^\s*(?:[-*]|\d+\.)\s+/, '')
  .replace(/[|*`_>#]/g, ' ').replace(/\s+/g, ' ').trim();
function annotate(md) {
  const outline = [], references = [], footnotes = {};
  const used = new Map();
  const stack = [];                     // [{ level, title, anchor }]
  let fence = false, lastText = '', position = 0;
  const where = () => ({
    section: stack.map(h => h.title),
    anchor: stack.length ? stack[stack.length - 1].anchor : null,
  });
  for (const line of md.split('\n')) {
    if (/^\s*```/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    if (/^\[\^c\d+\]:/.test(line)) continue;        // footnote definitions
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const title = plainText(h[2]);
      let anchor = ghSlug(h[2]);
      const n = used.get(anchor) || 0;
      used.set(anchor, n + 1);
      if (n) anchor = `${anchor}-${n}`;
      const level = h[1].length;
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      stack.push({ level, title, anchor });
      outline.push({ level, title, anchor });
      lastText = '';
      continue;
    }
    const lineText = plainText(line.replace(/!?\[[^\]]*\]\(\.\.\/attachments\/[^)]*\)/g, ''));
    for (const m of line.matchAll(/(!?)\[([^\]]*)\]\((\.\.\/attachments\/[^)\s]+)\)/g)) {
      const file = safeDecode(m[3].slice(3));
      const kind = m[1] ? (/^diagram:/.test(m[2]) ? 'diagram' : 'image') : 'file';
      references.push({ file, kind, label: m[2], ...where(),
        context: (lineText.length >= 15 ? lineText : (lastText + (lineText ? ' ' + lineText : ''))).trim().slice(0, 240) || null,
        position: ++position });
    }
    for (const m of line.matchAll(/\[\^(c\d+)\](?!:)/g)) {
      if (!footnotes[m[1]]) footnotes[m[1]] = { ...where(), context: lineText.slice(0, 240) };
    }
    if (lineText.length >= 3 && !/^\[(?:image|diagram):[^\]]*\]$/.test(lineText)) lastText = lineText;
  }
  return { outline, references, footnotes };
}

// ── zip ──
const enc = new TextEncoder();
const ROOT_DIR = exportName + '/';
// d.path is reserved already; everything else gets a unique path here
const addAt = async (path, text) => {
  const bytes = enc.encode(text);
  zipFiles.push({ path, bytes });
  return { path, size: bytes.length, sha256: await sha256(bytes) };
};
const add = async (p, text) => {
  const path = uniquePath(p);
  const bytes = enc.encode(text);
  zipFiles.push({ path, bytes });
  return { path, size: bytes.length, sha256: await sha256(bytes) };
};

const pageEntries = [], issueEntries = [];
for (const d of items) {
  if (d.kind === 'confluence') {
    const mdText_ = confluenceMarkdown(d);
    const ann = annotate(mdText_);
    for (const c of d.comments) {
      if (c.footnote && ann.footnotes[c.footnote]) Object.assign(c, { anchoredAt: { file: docPath(d), ...ann.footnotes[c.footnote] } });
    }
    const files = { md: await addAt(d.path, mdText_) };
    if (d.source) files.storage = await add(`pages/${d.stem}.storage.html`, d.source);
    if (d.viewHtml) files.view = await add(`pages/${d.stem}.view.html`, d.viewHtml);
    if (d.comments.length) files.comments = await add(`pages/${d.stem}.comments.json`, JSON.stringify(d.comments, null, 2) + '\n');
    pageEntries.push({
      id: d.id, site: d.site.base, title: d.title, space: d.space, url: d.url, version: d.version, updated: d.updated, createdBy: d.createdBy,
      parent: d.parent, breadcrumbs: d.breadcrumbs, depth: d.depth, via: d.via, from: d.from, fromSite: d.fromSite, api: d.api, labels: d.labels,
      summary: firstSentence(d.markdown), files,
      links: d.links, children: d.children, includes: d.includes, jiraKeys: d.jiraKeys, externalLinks: d.externalLinks,
      images: d.images, linkedFiles: d.files, diagrams: d.diagramFiles, otherFiles: d.extraFiles,
      attachments: d.attachments, commentCount: d.comments.length,
      inlineComments: d.comments.filter(c => c.footnote).map(c => ({ id: c.id, footnote: c.footnote, markerRef: c.markerRef,
        selection: c.inlineSelection, resolution: c.resolution, ...(c.anchoredAt || {}) })),
      outline: ann.outline, references: ann.references,
    });
  } else {
    const mdText_ = jiraMarkdown(d);
    const ann = annotate(mdText_);
    const files = { md: await addAt(d.path, mdText_) };
    files.json = await add(`issues/${d.fileKey}.json`, JSON.stringify(d.raw, null, 2) + '\n');
    if (d.comments.length) files.comments = await add(`issues/${d.fileKey}.comments.json`, JSON.stringify(d.comments, null, 2) + '\n');
    issueEntries.push({
      key: d.key, id: d.id, site: d.site.base, title: d.title, type: d.type, status: d.status, priority: d.priority, project: d.project,
      url: d.url, created: d.created, updated: d.updated, resolution: d.resolution, assignee: d.assignee, reporter: d.reporter,
      labels: d.labels, components: d.components, fixVersions: d.fixVersions, portal: d.portal,
      depth: d.depth, via: d.via, from: d.from, fromSite: d.fromSite, summary: firstSentence((d.sections[0] || {}).markdown), files,
      parent: d.parent, children: d.children, links: d.links, remoteLinks: d.remoteLinks,
      mentionedKeys: d.mentionedKeys, attachments: d.attachments, commentCount: d.comments.length,
      outline: ann.outline, references: ann.references,
    });
  }
}

const unfollowedList = [...unfollowed.values()];
const crossSiteList = [...crossSite.values()];

// INDEX.md: where to start reading
const idx = [
  `# ${root.kind === 'jira' ? root.key + ': ' : ''}${root.title}`, '',
  `Exported ${stampIso.slice(0, 16).replace('T', ' ')} UTC from ${base}`, '',
  `${counts.pages} Confluence pages · ${counts.issues} Jira issues · ${counts.files} files · ${counts.comments} comments`, '',
];
if (warnings.length) idx.push('**Incomplete export:**', ...warnings.map(w => `- ${w}`), '');
idx.push('## Contents', '');
for (const d of items) {
  const ind = '  '.repeat(Math.min(d.depth, 3));
  const label = (d.kind === 'jira' ? `${d.key}: ${d.title}` : d.title) + (d.site.root ? '' : ` (${d.site.label})`);
  const sum = d.kind === 'jira' ? firstSentence((d.sections[0] || {}).markdown) : firstSentence(d.markdown);
  idx.push(`${ind}- [${mdText(label)}](${enc_(d.path)})` +
           ` — ${d.via === 'root' ? 'start' : d.via}${d.kind === 'jira' && d.status ? ', ' + d.status : ''}` + (sum ? `  \n${ind}  ${sum}` : ''));
}
if (unfollowedList.length) {
  idx.push('', `## Not included (${unfollowedList.length})`, '', '| Item | Reason | Linked from |', '| --- | --- | --- |');
  for (const u of unfollowedList.slice(0, 300)) {
    const label = u.key || u.title || u.text || u.id || '';
    idx.push(`| ${cell(label)}${u.title && u.key ? ' ' + cell(u.title) : ''}${u.site ? ' (' + cell(u.site) + ')' : ''} | ${u.reason} | ${cell(u.from || '')} |`);
  }
  if (unfollowedList.length > 300) idx.push('', `…and ${unfollowedList.length - 300} more in manifest.json`);
}
if (crossSiteList.length) {
  idx.push('', `## Links to other Confluence / Jira sites (${crossSiteList.length})`, '',
           'Not followed: these sites are not connected. Add them under "Connected sites" in the extension settings, or export them separately.', '');
  for (const c of crossSiteList.slice(0, 200)) idx.push(`- ${c.kind} ${c.key || c.id || c.title || ''}${c.url ? ' — ' + c.url : ''}`);
}
const indexFile = await add('INDEX.md', idx.join('\n') + '\n');

const readme = [
  `# About this export`, '',
  'Made by Page Export for Confluence and Jira. It is a snapshot of the page or issue it was started on, and of the items it links to, as far as the settings allowed.', '',
  '- Start with `INDEX.md`: what is inside, a one-line summary of each item, and what was left out.',
  '- `pages/*.md` and `issues/*.md` are the readable copies. Links between exported items are relative; links to anything else keep their web address.',
  '- `pages/*.storage.html` is the Confluence page source exactly as stored (macros, layout). `pages/*.view.html` is the page as rendered.',
  '- `issues/*.json` is the Jira REST answer for the issue, with every field. Field names are under `names`.',
  '- `*.comments.json` holds comments with authors, dates, replies and, for inline comments, the text they were made on.',
  '- `attachments/<page id or issue key>/` holds the images and files.',
  '- `manifest.json` lists every item, file and checksum, the settings used, and every linked item that was NOT exported with the reason.', '',
  'If something you need is listed as not included, export that page or issue on its own and keep both exports together.', '',
].join('\n');
const readmeFile = await add('README.md', readme);

const manifest = {
  format: 'page-export',
  formatVersion: 1,
  extractor: `page-export ${VERSION}`,
  source: { kind: KIND, site: TAB_ORIGIN, base: ROOT_SITE.base },
  sites: SITES.map(x => ({ kind: x.kind, base: x.base, root: !!x.root, ...(x.auto ? { auto: true } : {}),
                           pages: items.filter(d => d.site === x && d.kind === 'confluence').length,
                           issues: items.filter(d => d.site === x && d.kind === 'jira').length })),
  sitesNotAllowed: PENDING_SITES.map(x => ({ kind: x.kind, base: x.base })),
  root: root.kind === 'jira' ? { kind: 'jira', key: root.key, title: root.title, url: root.url }
                             : { kind: 'confluence', id: root.id, title: root.title, url: root.url },
  exportedAt: stampIso,
  name: exportName,
  authoritative: {
    confluence: 'pages/*.storage.html (storage format); *.md is a readable copy',
    jira: 'issues/*.json (REST response); *.md is a readable copy',
  },
  settings: {
    depth: CFG.depth, maxPages: CFG.maxPages, followChildren: CFG.followChildren, followLinks: CFG.followLinks,
    followIncludes: CFG.followIncludes, sameSpaceOnly: CFG.sameSpaceOnly, extraSpaces: CFG.extraSpaces,
    sameProjectOnly: CFG.sameProjectOnly, extraProjects: CFG.extraProjects, followFieldKeys: CFG.followFieldKeys, maxPageTokens: CFG.maxPageTokens,
    excludeTitles: CFG.excludeTitles, attachments: CFG.attachments, maxFileBytes: CFG.maxFileBytes,
    maxTotalBytes: CFG.maxTotalBytes, includeComments: CFG.includeComments, includeHistory: CFG.includeHistory,
  },
  counts,
  complete: !warnings.length,
  warnings,
  files: { index: indexFile.path, readme: readmeFile.path },
  pages: pageEntries,
  issues: issueEntries,
  unfollowed: unfollowedList,
  crossSiteLinks: crossSiteList,
};
zipFiles.unshift({ path: 'manifest.json', bytes: enc.encode(JSON.stringify(manifest, null, 2) + '\n') });

// Everything inside one folder named like the zip, sorted: manifest, README, INDEX first.
const order = p => (p === 'manifest.json' ? 0 : p === 'README.md' ? 1 : p === 'INDEX.md' ? 2 : 3);
zipFiles.sort((a, b) => order(a.path) - order(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
const zip = await buildZip(zipFiles.map(f => ({ path: ROOT_DIR + f.path, bytes: f.bytes })));
const zipName = `${exportName}.zip`;
await downloadBlob(zipName, zip);

log(`done in ${counts.seconds}s: ${counts.pages} pages, ${counts.issues} issues, ${counts.files} files` +
    (counts.filesMissing ? ` (${counts.filesMissing} not included)` : '') + `, ${counts.comments} comments, ${num(zip.size)} bytes`);
if (unfollowedList.length) log(`${unfollowedList.length} linked item(s) not exported: listed in INDEX.md and manifest.json`);
for (const w of warnings) warn(w);
log(`saved: ${zipName}`);
window.__CONFLUENCE_MANIFEST__ = manifest;
report('done', { file: zipName, counts, warnings });

} catch (e) {
  fail('Export failed: ' + ((e && e.message) || e) + '. Reload the page and try again; if it keeps failing, lower the depth.');
  console.error(e);
} finally {
  window.__CONFLUENCE_EXPORT_RUNNING__ = false;
  window.__PAGE_EXPORT_CANCEL__ = false;
}
})();
