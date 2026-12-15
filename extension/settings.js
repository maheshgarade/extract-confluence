'use strict';
/* Shared by popup.js and options.js: defaults, storage, validation,
   settings-file import/export, and the mapping to the exporter's config. */

const PE_DEFAULTS = {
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
  followFieldKeys: false,
  extraProjects: '',
  maxPages: 80,
  maxPageTokens: 25000,
  maxFileMB: 25,
  maxTotalMB: 500,
  excludeTitles: '\\[Deprecated\\]',
  dropTableRows: 'history log\nother incoming links\nincoming links',
  delayMs: 100,
};
const PE_SITE_TYPES = ['confluence', 'jira'];
const PE_SETTINGS_FORMAT = 'page-export-settings';
const PE_SETTINGS_VERSION = 1;
// Files fetched from a connected site travel through the extension's message
// channel, which has a size limit.
const PE_MAX_CROSS_SITE_FILE_MB = 40;

const peLines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);
const peKeys = s => (Array.isArray(s) ? s : String(s || '').split(/[\s,;]+/)).map(x => String(x).trim().toUpperCase()).filter(Boolean);
const peClamp = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt; };

/** "https://host/ctx/" -> { url: "https://host/ctx", origin, pattern } or null */
function peNormalizeSiteUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (_) { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname) return null;
  let path = u.pathname.replace(/\/+$/, '');
  // People paste page links; keep only the site part (context path included).
  const cut = path.search(/\/(display|pages|spaces|browse|secure|projects|servicedesk|plugins|rest)(\/|$)/);
  if (cut >= 0) path = path.slice(0, cut);
  if (path === '/wiki' || path.endsWith('/wiki')) { /* Confluence Cloud context path stays */ }
  return { url: u.origin + path, origin: u.origin, pattern: u.origin + '/*' };
}

function peSiteProblems(sites) {
  const problems = [];
  const seen = new Set();
  (sites || []).forEach((s, i) => {
    const n = peNormalizeSiteUrl(s && s.url);
    if (!n) { problems.push(`site ${i + 1}: "${(s && s.url) || ''}" is not a web address (https://…)`); return; }
    if (!PE_SITE_TYPES.includes(s.type)) problems.push(`site ${i + 1}: type must be "confluence" or "jira"`);
    const k = `${s.type}|${n.url}`;
    if (seen.has(k)) problems.push(`site ${i + 1}: ${n.url} is listed twice`);
    seen.add(k);
  });
  return problems;
}

/** Form values (strings/booleans) -> exporter config + problems */
function peToCfg(s, sites) {
  const problems = [];
  const patterns = peLines(s.excludeTitles);
  for (const p of patterns) {
    try { new RegExp(p, 'i'); } catch (e) { problems.push(`"${p}" is not a valid pattern (${e.message})`); }
  }
  for (const k of peKeys(s.extraSpaces)) if (!/^[A-Z0-9~_.-]+$/i.test(k)) problems.push(`"${k}" does not look like a space key`);
  for (const k of peKeys(s.extraProjects)) if (!/^[A-Z][A-Z0-9_]*$/.test(k)) problems.push(`"${k}" does not look like a project key`);
  problems.push(...peSiteProblems(sites));
  const cfg = {
    depth: peClamp(s.depth, 0, 3, 1),
    attachments: ['referenced', 'all', 'none'].includes(s.attachments) ? s.attachments : 'referenced',
    includeComments: !!s.includeComments,
    followChildren: !!s.followChildren,
    followLinks: !!s.followLinks,
    output: s.output === 'bundle' ? 'bundle' : 'zip',
    followIncludes: !!s.followIncludes,
    sameSpaceOnly: !!s.sameSpaceOnly,
    extraSpaces: peKeys(s.extraSpaces),
    sameProjectOnly: !!s.sameProjectOnly,
    includeHistory: !!s.includeHistory,
    followFieldKeys: !!s.followFieldKeys,
    extraProjects: peKeys(s.extraProjects),
    maxPages: peClamp(s.maxPages, 1, 1000, PE_DEFAULTS.maxPages),
    maxPageTokens: peClamp(s.maxPageTokens, 0, 10000000, PE_DEFAULTS.maxPageTokens),
    maxFileBytes: peClamp(s.maxFileMB, 1, 2000, PE_DEFAULTS.maxFileMB) * 1024 * 1024,
    maxCrossSiteFileBytes: Math.min(peClamp(s.maxFileMB, 1, 2000, PE_DEFAULTS.maxFileMB), PE_MAX_CROSS_SITE_FILE_MB) * 1024 * 1024,
    maxTotalBytes: peClamp(s.maxTotalMB, 1, 4000, PE_DEFAULTS.maxTotalMB) * 1024 * 1024,
    excludeTitles: patterns,
    dropTableRows: peLines(s.dropTableRows).map(x => x.toLowerCase()),
    delayMs: peClamp(s.delayMs, 0, 5000, PE_DEFAULTS.delayMs),
  };
  return { cfg, problems };
}

async function peStorageGet(defaults) {
  try { return await chrome.storage.sync.get(defaults); }
  catch (_) { try { return await chrome.storage.local.get(defaults); } catch (__) { return { ...defaults }; } }
}
async function peStorageSet(values) {
  try { await chrome.storage.sync.set(values); }
  catch (_) { try { await chrome.storage.local.set(values); } catch (__) { /* not remembered */ } }
}
async function peLoadSettings() { return peStorageGet(PE_DEFAULTS); }
async function peSaveSettings(s) {
  const clean = {};
  for (const k of Object.keys(PE_DEFAULTS)) if (k in s) clean[k] = s[k];
  await peStorageSet(clean);
}
async function peLoadSites() {
  const { sites } = await peStorageGet({ sites: [] });
  return Array.isArray(sites) ? sites.filter(x => x && x.url) : [];
}
async function peSaveSites(sites) {
  await peStorageSet({ sites: (sites || []).map(s => ({ type: s.type, url: s.url, name: s.name || '' })) });
}

/** Which configured sites the browser has allowed the extension to read. */
async function peSiteAccess(sites) {
  const out = [];
  for (const s of sites || []) {
    const n = peNormalizeSiteUrl(s.url);
    if (!n) { out.push({ ...s, granted: false, invalid: true }); continue; }
    let granted = false;
    try { granted = await chrome.permissions.contains({ origins: [n.pattern] }); } catch (_) {}
    out.push({ ...s, url: n.url, origin: n.origin, pattern: n.pattern, granted });
  }
  return out;
}

const PE_SECRET_WORDS = /token|password|passwd|secret|apikey|api_key|bearer|cookie|credential/i;
// A real setting such as maxPageTokens is never treated as a secret.
const peIsSecretKey = k => PE_SECRET_WORDS.test(k) && !(k in PE_DEFAULTS);

/** Parse an uploaded settings file. Never keeps anything that looks like a secret. */
function peParseSettingsFile(text) {
  const problems = [], warnings = [];
  let j;
  try { j = JSON.parse(text); } catch (e) { return { problems: [`not valid JSON (${e.message})`], warnings, settings: null, sites: null }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { problems: ['the file must contain one JSON object'], warnings, settings: null, sites: null };
  if (j.format && j.format !== PE_SETTINGS_FORMAT) problems.push(`"format" is "${j.format}", expected "${PE_SETTINGS_FORMAT}"`);
  if (j.version && Number(j.version) > PE_SETTINGS_VERSION) warnings.push(`made by a newer version (${j.version}); unknown settings are ignored`);

  const secretPaths = [];
  const scan = (v, p) => {
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
      if (peIsSecretKey(k)) secretPaths.push(p ? `${p}.${k}` : k);
      else scan(x, p ? `${p}.${k}` : k);
    }
  };
  scan(j, '');
  if (secretPaths.length) warnings.push(`ignored ${secretPaths.join(', ')}: tokens and passwords are never stored; the extension uses your browser login`);

  // settings may be nested under "settings" or written at the top level
  const src = j.settings && typeof j.settings === 'object' ? j.settings : j;
  const settings = {};
  const unknown = [];
  for (const [k, v] of Object.entries(src)) {
    if (['format', 'version', 'exportedAt', 'sites', 'settings', 'name', 'description'].includes(k) || peIsSecretKey(k)) continue;
    if (!(k in PE_DEFAULTS)) { unknown.push(k); continue; }
    const d = PE_DEFAULTS[k];
    if (typeof d === 'boolean') settings[k] = v === true || v === 'true';
    else if (typeof d === 'number') { const n = Number(v); if (Number.isFinite(n)) settings[k] = n; else problems.push(`"${k}" must be a number`); }
    else settings[k] = Array.isArray(v) ? v.join(k === 'excludeTitles' || k === 'dropTableRows' ? '\n' : ', ') : String(v);
  }
  if (unknown.length) warnings.push(`unknown settings ignored: ${unknown.join(', ')}`);

  let sites = null;
  if (j.sites !== undefined) {
    if (!Array.isArray(j.sites)) problems.push('"sites" must be a list');
    else {
      sites = j.sites.map(s => (typeof s === 'string' ? { type: '', url: s } : { type: String(s.type || '').toLowerCase(), url: s.url, name: s.name || '' }));
      sites = sites.map(s => ({ ...s, url: (peNormalizeSiteUrl(s.url) || { url: s.url }).url }));
      problems.push(...peSiteProblems(sites));
    }
  }
  return { problems, warnings, settings, sites };
}

function peBuildSettingsFile(settings, sites) {
  const out = { format: PE_SETTINGS_FORMAT, version: PE_SETTINGS_VERSION, exportedAt: new Date().toISOString(),
                sites: (sites || []).map(s => ({ type: s.type, url: s.url, ...(s.name ? { name: s.name } : {}) })), settings: {} };
  for (const k of Object.keys(PE_DEFAULTS)) {
    const v = settings[k];
    if (k === 'excludeTitles' || k === 'dropTableRows') out.settings[k] = peLines(v);
    else if (k === 'extraSpaces' || k === 'extraProjects') out.settings[k] = peKeys(v);
    else if (typeof PE_DEFAULTS[k] === 'number') out.settings[k] = Number(v);
    else out.settings[k] = v;
  }
  return JSON.stringify(out, null, 2) + '\n';
}
