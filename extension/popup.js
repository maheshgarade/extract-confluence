'use strict';
/* Popup: the page or issue in this tab, quick settings, export / cancel and
   progress. Everything else lives on the settings page (options.html).
   Uses settings.js. */

const $ = id => document.getElementById(id);
const QUICK = ['depth', 'attachments', 'includeComments', 'followChildren', 'followLinks'];
let settings = { ...PE_DEFAULTS };
let sites = [];
let tabId = null;
let tabOrigin = '';

function readQuick() {
  const s = { ...settings };
  for (const k of QUICK) { const el = $(k); s[k] = el.type === 'checkbox' ? el.checked : el.value; }
  return s;
}
function writeQuick(s) {
  for (const k of QUICK) { const el = $(k); if (el.type === 'checkbox') el.checked = !!s[k]; else el.value = s[k] ?? PE_DEFAULTS[k]; }
  const textOnly = s.output === 'bundle';
  $('attachments').disabled = textOnly;
  $('includeComments').disabled = textOnly;
}

function showProblems(list) {
  const el = $('formError');
  el.hidden = !list.length;
  el.textContent = list.length ? 'Please fix in the settings:\n• ' + list.join('\n• ') : '';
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
  $('export').disabled = on;
  $('cancel').hidden = !on;
}

async function describeSites() {
  const acc = await peSiteAccess(sites);
  const usable = acc.filter(a => a.url && !a.invalid && (a.granted || a.origin === tabOrigin));
  const waiting = acc.filter(a => a.url && !a.invalid && !a.granted && a.origin !== tabOrigin);
  const line = $('sitesLine');
  if (!acc.length) line.textContent = 'No connected sites: links to other sites are listed, not followed.';
  else line.textContent = `Connected sites: ${usable.length} ready` + (waiting.length ? `, ${waiting.length} not allowed yet (open the settings to allow)` : '') + '.';
  return { usable, waiting };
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
    origin: location.origin,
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
  settings = await peLoadSettings();
  sites = await peLoadSites();
  writeQuick(settings);
  for (const k of QUICK) $(k).addEventListener('change', async () => {
    settings = readQuick();
    await peSaveSettings(settings);
  });
  $('openSettings').addEventListener('click', () => {
    try { chrome.runtime.openOptionsPage(); } catch (_) { window.open('options.html'); }
  });

  let tab;
  try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); }
  catch (e) { $('pageStatus').textContent = 'Could not find the current tab.'; return; }
  tabId = tab && tab.id;
  if (tabId == null) { $('pageStatus').textContent = 'Could not find the current tab.'; return; }
  try { tabOrigin = new URL(tab.url || '').origin; } catch (_) { tabOrigin = ''; }

  let info = null;
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: probePage });
    info = res && res.result;
  } catch (e) {
    $('pageStatus').textContent = explainInjectError(e, tab.url);
    await describeSites();
    return;
  }
  if (info && info.origin) tabOrigin = info.origin;
  await describeSites();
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
  settings = readQuick();
  const { cfg, problems } = peToCfg(settings, sites);
  showProblems(problems);
  if (problems.length) return;
  const { usable, waiting } = await describeSites();
  cfg.connectedSites = usable.map(s => ({ type: s.type, url: s.url }));
  cfg.pendingSites = waiting.map(s => ({ type: s.type, url: s.url }));
  setRunning(true);
  $('log').textContent = '';
  setResult('Exporting… you can close this popup; progress also shows on the page.');
  await peSaveSettings(settings);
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
