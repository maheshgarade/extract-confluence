'use strict';
/* Settings page: all export settings, connected sites with per-site access,
   settings file import / export. Uses settings.js. */

const $ = id => document.getElementById(id);
let sites = [];            // [{ type, url, name }]
let access = [];           // peSiteAccess(sites)

function readForm() {
  const s = {};
  for (const k of Object.keys(PE_DEFAULTS)) {
    const el = $(k);
    if (el) s[k] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return s;
}
function writeForm(s) {
  for (const k of Object.keys(PE_DEFAULTS)) {
    const el = $(k);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!s[k];
    else el.value = s[k] ?? PE_DEFAULTS[k];
  }
}

function notice(text, kind) {
  const n = $('notice');
  n.hidden = !text;
  n.textContent = text || '';
  n.className = 'notice' + (kind === 'warn' ? ' warn' : '');
  if (text) n.scrollIntoView({ block: 'nearest' });
}
function showProblems(list) {
  const el = $('formError');
  el.hidden = !list.length;
  el.textContent = list.length ? 'Please fix:\n• ' + list.join('\n• ') : '';
}
function validate() {
  const { problems } = peToCfg(readForm(), sites.filter(s => s.url));
  showProblems(problems);
  return problems;
}

async function refreshAccess() {
  access = await peSiteAccess(sites);
  renderSites();
}

function renderSites() {
  const body = $('sitesBody');
  body.textContent = '';
  if (!sites.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.className = 'empty';
    td.textContent = 'No connected sites. Exports read only the site they start on.';
    tr.appendChild(td);
    body.appendChild(tr);
  }
  sites.forEach((site, i) => {
    const tr = document.createElement('tr');

    const tdType = document.createElement('td');
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', `Type of site ${i + 1}`);
    for (const t of PE_SITE_TYPES) {
      const o = document.createElement('option');
      o.value = t; o.textContent = t === 'jira' ? 'Jira' : 'Confluence';
      sel.appendChild(o);
    }
    sel.value = PE_SITE_TYPES.includes(site.type) ? site.type : 'confluence';
    sel.addEventListener('change', async () => { sites[i].type = sel.value; sites[i].typeChosen = true; await commitSites(); });
    tdType.appendChild(sel);

    const tdUrl = document.createElement('td');
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = site.url || '';
    inp.placeholder = 'https://wiki.example.com';
    inp.setAttribute('aria-label', `Address of site ${i + 1}`);
    inp.addEventListener('change', async () => {
      const n = peNormalizeSiteUrl(inp.value);
      sites[i].url = n ? n.url : inp.value.trim();
      if (n && !site.typeChosen) {
        // guess the type from the address people paste
        if (/\/(browse|secure|jira|servicedesk)(\/|$)|jira/i.test(inp.value)) sites[i].type = 'jira';
        else if (/\/(wiki|display|pages|spaces|confluence)(\/|$)|wiki|confluence/i.test(inp.value)) sites[i].type = 'confluence';
      }
      await commitSites();
    });
    tdUrl.appendChild(inp);

    const tdAccess = document.createElement('td');
    const a = access[i] || {};
    const badge = document.createElement('span');
    if (!site.url) { badge.className = 'badge need'; badge.textContent = 'address needed'; }
    else if (a.invalid) { badge.className = 'badge bad'; badge.textContent = 'not a web address'; }
    else if (a.granted) { badge.className = 'badge ok'; badge.textContent = 'allowed'; }
    else { badge.className = 'badge need'; badge.textContent = 'not allowed yet'; }
    tdAccess.appendChild(badge);

    const tdDel = document.createElement('td');
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon';
    del.title = 'Remove this site';
    del.setAttribute('aria-label', `Remove site ${i + 1}`);
    del.textContent = '✕';
    del.addEventListener('click', async () => {
      const removed = sites.splice(i, 1)[0];
      await commitSites();
      const n = removed && peNormalizeSiteUrl(removed.url);
      if (n && !sites.some(s => (peNormalizeSiteUrl(s.url) || {}).origin === n.origin)) {
        try { await chrome.permissions.remove({ origins: [n.pattern] }); } catch (_) { /* not granted or not removable */ }
      }
      await refreshAccess();
    });
    tdDel.appendChild(del);

    tr.append(tdType, tdUrl, tdAccess, tdDel);
    body.appendChild(tr);
  });
  const missing = access.filter(a => a.url && !a.invalid && !a.granted);
  $('grantAll').hidden = !missing.length;
  $('grantAll').textContent = missing.length === 1 ? `Allow access to ${new URL(missing[0].url).host}` : `Allow access to ${missing.length} sites`;
}

async function commitSites() {
  validate();
  await peSaveSites(sites.filter(s => s.url));
  await refreshAccess();
}

// Must run straight from the click: the browser only shows the permission
// prompt in response to a user action.
function grantAccess() {
  const patterns = [...new Set(access.filter(a => a.url && !a.invalid && !a.granted).map(a => a.pattern))];
  if (!patterns.length) return;
  chrome.permissions.request({ origins: patterns }).then(async ok => {
    await refreshAccess();
    notice(ok ? 'Access allowed. Links to these sites will be followed; stay logged in to them in this browser.'
              : 'Access was not allowed. Links to these sites will be listed in exports, not followed.', ok ? '' : 'warn');
  }, e => notice('Could not ask for access: ' + ((e && e.message) || e), 'warn'));
}

function exportFile() {
  const text = peBuildSettingsFile(readForm(), sites.filter(s => s.url));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = 'page-export-settings.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  notice('Saved page-export-settings.json to your Downloads folder.');
}

async function importText(text) {
  const r = peParseSettingsFile(text);
  if (r.problems.length) {
    notice('Not imported:\n• ' + r.problems.join('\n• ') + (r.warnings.length ? '\n\nAlso:\n• ' + r.warnings.join('\n• ') : ''), 'warn');
    return false;
  }
  const merged = { ...readForm(), ...(r.settings || {}) };
  writeForm(merged);
  await peSaveSettings(merged);
  if (r.sites) sites = r.sites.map(s => ({ type: s.type, url: s.url, name: s.name || '' }));
  await commitSites();
  const need = access.filter(a => a.url && !a.invalid && !a.granted).length;
  const lines = [`Imported ${Object.keys(r.settings || {}).length} settings` + (r.sites ? ` and ${r.sites.length} connected sites.` : '.')];
  if (need) lines.push(`Click "Allow access" so the extension may read ${need === 1 ? 'this site' : 'these ' + need + ' sites'}.`);
  lines.push(...r.warnings);
  notice(lines.join('\n'), r.warnings.length ? 'warn' : '');
  return true;
}

async function init() {
  writeForm(await peLoadSettings());
  sites = await peLoadSites();
  await refreshAccess();
  validate();

  document.querySelectorAll('section input:not([type=file]), section select, section textarea').forEach(el => {
    if (el.closest('#sitesBody')) return;
    el.addEventListener('change', async () => {
      validate();
      await peSaveSettings(readForm());
    });
  });
  $('addSite').addEventListener('click', () => {
    sites.push({ type: 'confluence', url: '' });
    access.push({});
    renderSites();
    const inputs = $('sitesBody').querySelectorAll('input[type=text]');
    if (inputs.length) inputs[inputs.length - 1].focus();
  });
  $('grantAll').addEventListener('click', grantAccess);
  $('exportFile').addEventListener('click', exportFile);
  $('importFile').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', async () => {
    const file = $('fileInput').files[0];
    $('fileInput').value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) { notice('That file is too large to be a settings file.', 'warn'); return; }
    try { await importText(await file.text()); }
    catch (e) { notice('Could not read the file: ' + ((e && e.message) || e), 'warn'); }
  });
  $('reset').addEventListener('click', async () => {
    writeForm(PE_DEFAULTS);
    await peSaveSettings(PE_DEFAULTS);
    validate();
    notice('Settings reset to defaults. Connected sites were kept.');
  });
}

init();
