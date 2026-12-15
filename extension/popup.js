'use strict';

// Defaults shown in the popup. toCfg() maps them onto the exporter's settings.
const DEFAULTS = {
  depth: 1,
  attachments: 'referenced',
  includeComments: true,
  followChildren: true,
  followLinks: true,
  output: 'zip',
  followIncludes: true,
  sameSpaceOnly: true,
  extraSpaces: '',
  sameProjectOnly: false,
  includeHistory: false,
  extraProjects: '',
  maxPages: 80,
  maxPageTokens: 25000,
  maxFileMB: 25,
  maxTotalMB: 500,
  excludeTitles: '\\[Deprecated\\]',
  dropTableRows: 'history log\nother incoming links\nincoming links',
  delayMs: 100,
};

const $ = id => document.getElementById(id);
const lines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);
const keys = s => String(s || '').split(/[\s,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean);
const clamp = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt; };
let tabId = null;
let running = false;

/** Settings -> exporter config, or a list of problems to show instead. */
function toCfg(s) {
  const problems = [];
  const patterns = lines(s.excludeTitles);
  for (const p of patterns) {
    try { new RegExp(p, 'i'); } catch (e) { problems.push(`"${p}" is not a valid pattern (${e.message})`); }
  }
  for (const k of keys(s.extraSpaces)) if (!/^[A-Z0-9~_.-]+$/i.test(k)) problems.push(`"${k}" does not look like a space key`);
  for (const k of keys(s.extraProjects)) if (!/^[A-Z][A-Z0-9_]*$/.test(k)) problems.push(`"${k}" does not look like a project key`);
  const cfg = {
    depth: clamp(s.depth, 0, 3, 1),
    attachments: ['referenced', 'all', 'none'].includes(s.attachments) ? s.attachments : 'referenced',
    includeComments: !!s.includeComments,
    followChildren: !!s.followChildren,
    followLinks: !!s.followLinks,
    output: s.output === 'bundle' ? 'bundle' : 'zip',
    followIncludes: !!s.followIncludes,
    sameSpaceOnly: !!s.sameSpaceOnly,
    extraSpaces: keys(s.extraSpaces),
    sameProjectOnly: !!s.sameProjectOnly,
    includeHistory: !!s.includeHistory,
    extraProjects: keys(s.extraProjects),
    maxPages: clamp(s.maxPages, 1, 1000, DEFAULTS.maxPages),
    maxPageTokens: clamp(s.maxPageTokens, 0, 10000000, DEFAULTS.maxPageTokens),
    maxFileBytes: clamp(s.maxFileMB, 1, 2000, DEFAULTS.maxFileMB) * 1024 * 1024,
    maxTotalBytes: clamp(s.maxTotalMB, 1, 4000, DEFAULTS.maxTotalMB) * 1024 * 1024,
    excludeTitles: patterns,
    dropTableRows: lines(s.dropTableRows).map(x => x.toLowerCase()),
    delayMs: clamp(s.delayMs, 0, 5000, DEFAULTS.delayMs),
  };
  return { cfg, problems };
}

function readForm() {
  const s = {};
  for (const k of Object.keys(DEFAULTS)) {
    const el = $(k);
    if (el) s[k] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return s;
}

function writeForm(s) {
  for (const k of Object.keys(DEFAULTS)) {
    const el = $(k);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!s[k];
    else el.value = s[k] ?? DEFAULTS[k];
  }
  syncEnabled();
}

// Options that only apply to the zip format
function syncEnabled() {
  const zip = $('output').value === 'zip';
  for (const id of ['attachments', 'includeComments', 'maxFileMB', 'maxTotalMB', 'includeHistory']) $(id).disabled = !zip;
}

async function save() {
  try { await chrome.storage.sync.set(readForm()); }
  catch (_) {
    try { await chrome.storage.local.set(readForm()); } catch (__) { /* settings just won't be remembered */ }
  }
}

async function load() {
  try { return await chrome.storage.sync.get(DEFAULTS); }
  catch (_) {
    try { return await chrome.storage.local.get(DEFAULTS); } catch (__) { return { ...DEFAULTS }; }
  }
}

function showProblems(list) {
  const el = $('formError');
  el.hidden = !list.length;
  el.textContent = list.length ? 'Please fix:\n• ' + list.join('\n• ') : '';
}

function setResult(text, kind) {
  $('progress').hidden = false;
  const r = $('result');
  r.textContent = text;
  r.className = 'result' + (kind ? ' ' + kind : '');
}

function appendLog(text) {
  $('progress').hidden = false;
  const log = $('log');
  const all = (log.textContent ? log.textContent + '\n' : '') + text;
  log.textContent = all.split('\n').slice(-200).join('\n');
  log.scrollTop = log.scrollHeight;
}

function setRunning(on) {
  running = on;
  $('export').disabled = on;
  $('cancel').hidden = !on;
}

// Runs inside the tab: which Confluence page or Jira issue is this?
function probePage() {
  const meta = n => (document.querySelector(`meta[name="${n}"]`) || {}).content || '';
  const path = location.pathname;
  const keyRe = /([A-Z][A-Z0-9_]{0,29}-\d+)/i;
  const portal = path.match(new RegExp('/servicedesk/customer/portal/[^/]+/' + keyRe.source, 'i'));
  const browse = path.match(new RegExp('/browse/' + keyRe.source, 'i'))
              || path.match(new RegExp('/projects/[^/]+/(?:queues/.*?/|issues/)' + keyRe.source, 'i'));
  const sel = new URLSearchParams(location.search).get('selectedIssue');
  const issueKey = (portal && portal[1]) || (browse && browse[1]) || (sel && keyRe.test(sel) ? sel : '');
  const pageId = meta('ajs-page-id') || meta('ajs-content-id')
    || (path.match(/\/pages\/(\d+)/) || [])[1] || new URLSearchParams(location.search).get('pageId') || '';
  const editing = /\/(edit|edit-v2)\/|resumedraft|editpage\.action/.test(location.href);
  return {
    kind: issueKey ? 'jira' : (/^\d+$/.test(pageId) ? 'confluence' : null),
    id: issueKey ? issueKey.toUpperCase() : pageId,
    portal: !!portal,
    editing,
    title: issueKey ? document.title.replace(/\s*-\s*(Jira|JIRA).*$/, '') : (meta('ajs-page-title') || document.title.replace(/\s*-\s*Confluence.*$/, '')),
    running: !!window.__CONFLUENCE_EXPORT_RUNNING__,
    protocol: location.protocol,
  };
}

function explainInjectError(e, url) {
  const msg = String((e && e.message) || e);
  if (/^(chrome|edge|about|chrome-extension|devtools):/i.test(url || '') || /Cannot access a chrome|cannot be scripted|extensions gallery/i.test(msg)) {
    return 'The browser does not allow extensions on this tab. Open a Confluence page or Jira issue.';
  }
  if (/^file:/i.test(url || '')) return 'This is a local file, not a Confluence or Jira site.';
  if (/Frame with ID|No tab with id|tab was closed/i.test(msg)) return 'The tab changed or was closed. Click the extension icon again.';
  if (/permission|Cannot access contents/i.test(msg)) return 'The extension cannot access this tab. Reload the page, then click the extension icon again.';
  return 'Could not read this tab: ' + msg;
}

async function init() {
  writeForm(await load());
  document.querySelectorAll('input, select, textarea').forEach(el => el.addEventListener('change', () => {
    syncEnabled();
    showProblems(toCfg(readForm()).problems);
    save();
  }));
  $('reset').addEventListener('click', async () => {
    writeForm(DEFAULTS);
    showProblems([]);
    try { await chrome.storage.sync.set(DEFAULTS); } catch (_) {}
  });

  let tab;
  try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); }
  catch (e) { $('pageStatus').textContent = 'Could not find the current tab.'; return; }
  tabId = tab && tab.id;
  if (tabId == null) { $('pageStatus').textContent = 'Could not find the current tab.'; return; }

  let info = null;
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: probePage });
    info = res && res.result;
  } catch (e) {
    $('pageStatus').textContent = explainInjectError(e, tab.url);
    return;
  }
  if (!info || !info.kind) {
    $('pageStatus').textContent = 'No Confluence page or Jira issue found in this tab. Open a page or an issue (not a search, board, dashboard or space home) and try again.';
    return;
  }
  $('pageStatus').textContent = info.kind === 'jira'
    ? `Jira ${info.portal ? 'portal request' : 'issue'} ${info.id}`
    : `Confluence page ${info.id}`;
  $('pageTitle').textContent = info.title;
  if (info.editing) {
    $('formError').hidden = false;
    $('formError').textContent = 'This page is open in the editor. The export takes the last published version, not unsaved changes.';
  }
  if (info.protocol === 'http:') appendLog('Note: this site uses plain http; checksums are left out of the manifest.');
  if (info.running) {
    setRunning(true);
    setResult('An export is already running in this tab. Progress is shown at the bottom of the page.');
    return;
  }
  $('export').disabled = false;
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.source !== 'confluence-export') return;
  if (sender.tab && sender.tab.id !== tabId) return;
  if (msg.type === 'log' || msg.type === 'warn') appendLog((msg.type === 'warn' ? '⚠ ' : '') + msg.text);
  if (msg.type === 'error') { setResult(msg.text, 'err'); setRunning(false); }
  if (msg.type === 'done') {
    const c = msg.counts || {};
    const bits = [];
    if (c.pages) bits.push(`${c.pages} pages`);
    if (c.issues) bits.push(`${c.issues} issues`);
    if (c.files != null) bits.push(`${c.files} files`);
    if (c.comments != null) bits.push(`${c.comments} comments`);
    if (c.unfollowed) bits.push(`${c.unfollowed} linked items not exported`);
    const warns = (msg.warnings || []).length ? `\nIncomplete: ${msg.warnings.join('; ')}` : '';
    setResult(`Saved to Downloads:\n${msg.file}\n${bits.join(' · ')}${warns}`, warns ? '' : 'ok');
    setRunning(false);
  }
});

$('export').addEventListener('click', async () => {
  const { cfg, problems } = toCfg(readForm());
  showProblems(problems);
  if (problems.length) return;
  setRunning(true);
  $('log').textContent = '';
  setResult('Exporting… you can close this popup; progress also shows on the page.');
  await save();
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: c => { window.__CONFLUENCE_EXPORT_CFG__ = c; }, args: [cfg] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['page-export.js'] });
  } catch (e) {
    setResult(explainInjectError(e, ''), 'err');
    setRunning(false);
  }
});

$('cancel').addEventListener('click', async () => {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: () => { window.__PAGE_EXPORT_CANCEL__ = true; } });
    setResult('Cancelling… what was collected so far will still be saved.');
  } catch (e) {
    setResult(explainInjectError(e, ''), 'err');
  }
});

init();
