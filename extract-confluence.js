/**
 * Confluence -> Markdown bundle extractor (browser console edition)
 * =================================================================
 * Runs inside your logged-in Edge session, so it needs NO API token and NO
 * admin help. It calls Confluence's own REST API same-origin with your session
 * cookies, follows the page link graph (child pages + inline page links), and
 * downloads the result.
 *
 * Works on Confluence Data Center and Cloud.
 *
 * USAGE
 *   1. Open the root design-doc page in Edge.
 *   2. Press F12 -> Console tab.
 *   3. First time only: Edge blocks console pastes. Type  allow pasting
 *      and press Enter.
 *   4. Paste this whole file, press Enter. Watch the progress log.
 *   5. Files land in your Downloads folder.
 *
 * TIP: after the first run, save this in DevTools -> Sources -> Snippets.
 * It persists across restarts and re-runs with Ctrl+Enter, no pasting.
 */
(async () => {
'use strict';

// ─────────────────────────────────────────────────────────────────────────
// CONFIG — tune these, they are the whole knob set
// ─────────────────────────────────────────────────────────────────────────
const CFG = {
  // 1 is the right answer for a design item: it captures the page plus
  // everything it directly references. 2 pulls in the references OF those
  // references, which on a Netcracker design page means most of the CPQ space
  // (measured: 47% of a depth-2 bundle was second-hop pages nobody asked for).
  // To go deeper on one referenced page, re-run with that page as the root.
  depth:          1,
  maxPages:       80,     // hard stop, so a stray link can't pull in a whole space
  sameSpaceOnly:  true,   // ignore pages outside the root page's space
  extraSpaces:    [],     // e.g. ['ARCH','PLATFORM'] to allow more spaces
  followChildren: true,   // include child pages in the tree
  followLinks:    true,   // include pages linked from the body text
  delayMs:        100,    // politeness pause between requests

  // Safety valves. A single design page can run to 45k tokens; one of those
  // arriving by accident costs more than everything else combined.
  maxPageTokens:  25000,  // skip pages bigger than this (0 = no limit)
  excludeTitles:  ['^\\[Deprecated\\]', '\\[Deprecated\\]'],  // regex, case-insensitive

  // Data Center renders internal links as /display/SPACE/Page+Title with no
  // page id in them. Resolving title -> id costs one extra request per unique
  // title, cached across the whole run. Without this, most links on a DC page
  // are neither followed nor turned into relative file links.
  resolveTitleLinks: true,
  maxResolutions:    400,

  // Table rows whose first cell matches are dropped. These are changelog and
  // back-reference noise that cost a lot of tokens and teach an LLM nothing.
  // 'incoming links' is Confluence's own backlink list — redundant now that
  // each page gets a generated "Referenced by" section, and it carries raw URLs.
  dropTableRows: ['history log', 'other incoming links', 'incoming links'],

  // How to get the result off this machine:
  //   'bundle' -> ONE file to email as an attachment. Needs split-bundle.js
  //               (Node) on the machine that runs Cline.
  //   'files'  -> the finished, ready-to-use folder as separate downloads.
  //               Zip them in Explorer and email the zip. No Node needed
  //               anywhere. Edge asks once to allow multiple downloads.
  output:         'bundle',
  extension:      'txt',  // bundle mode only. 'txt' survives mail filters that
                          // quarantine unknown extensions like .md
};

// ─────────────────────────────────────────────────────────────────────────
// Plumbing
// ─────────────────────────────────────────────────────────────────────────
const origin  = location.origin;
const ctxPath = location.pathname.startsWith('/wiki') ? '/wiki' : '';
const base    = origin + ctxPath;
const api     = p => `${base}/rest/api${p}`;
const log     = (...a) => console.log('%c[confluence]', 'color:#0052CC;font-weight:bold', ...a);
const warn    = (...a) => console.warn('[confluence]', ...a);
const sleep   = ms => new Promise(r => setTimeout(r, ms));

function detectRootId() {
  const m = location.pathname.match(/\/pages\/(\d+)/);
  if (m) return m[1];
  const q = new URLSearchParams(location.search).get('pageId');
  if (q) return q;
  const meta = document.querySelector('meta[name="ajs-page-id"], meta[name="ajs-content-id"]');
  if (meta && meta.content) return meta.content;
  return null;
}

async function getJSON(url) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json', 'X-Atlassian-Token': 'no-check' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  return res.json();
}

const fetchPage = id =>
  getJSON(api(`/content/${id}?expand=body.view,version,space,ancestors,children.page`));

// title -> id resolution, for Data Center /display/ links. Cached for the run.
const titleCache = new Map();
let resolutions = 0;

async function resolveTitle(space, title) {
  const key = `${space}|${title}`;
  if (titleCache.has(key)) return titleCache.get(key);
  if (!CFG.resolveTitleLinks || resolutions >= CFG.maxResolutions) return null;
  resolutions++;
  let id = null;
  try {
    const j = await getJSON(api(
      `/content?spaceKey=${encodeURIComponent(space)}&title=${encodeURIComponent(title)}&limit=1`));
    if (j.results && j.results.length) id = String(j.results[0].id);
  } catch (_) { /* not found or no permission — fall back to absolute URL */ }
  titleCache.set(key, id);
  await sleep(30);
  return id;
}

// ─────────────────────────────────────────────────────────────────────────
// HTML -> Markdown
// ─────────────────────────────────────────────────────────────────────────
const SKIP_SELECTORS = [
  'style', 'script', 'noscript',
  '.toc-macro', '[data-macro-name="toc"]',
  '.plugin_pagetree', '.pagetree', '.child-display',
  '.confluence-information-macro-icon',
  '.expand-control-icon',
  '.conf-macro-render-error',
  '#comments-section', '.comment-actions',
];

function shouldSkip(el) {
  for (const sel of SKIP_SELECTORS) { try { if (el.matches(sel)) return true; } catch (_) {} }
  return false;
}

/**
 * draw.io / Gliffy macros render their entire config as a base64 JSON blob in
 * the page text — ~900 chars of noise each. Decode it just far enough to keep
 * the diagram's name, which is the only part worth any tokens.
 */
const B64_RUN = /[A-Za-z0-9+/]{200,}={0,2}/g;
function decodeDiagramBlob(b64) {
  try {
    const j = JSON.parse(atob(b64));
    const name = j.diagramName || j.previewName || j.diagramDisplayName || '';
    if (!name) return '';
    const clean = String(name).replace(/\.(png|svg|jpe?g)$/i, '');
    pageImages.push(clean);
    return `[diagram: ${clean}]`;
  } catch (_) {
    return '';
  }
}

// Links to pages that DC identifies only by title. toMd fills this per page;
// the crawl loop resolves them to ids afterwards.
let titleLinks = [];

// Visual content that could not be carried across as text. Recorded per page so
// the reader knows what is missing and can ask for a screenshot.
let pageImages = [];

function quoteBlock(text, label) {
  const body = text.trim().split('\n').map(l => '> ' + l).join('\n');
  return `\n\n> **${label}**\n${body}\n\n`;
}

function tableToMd(table, st) {
  let rows = Array.from(table.querySelectorAll(':scope > tbody > tr, :scope > thead > tr, :scope > tr'));
  if (!rows.length) return '';

  // Drop changelog / back-reference rows before doing any work on them.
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
    // Nested lists already carry their own absolute indentation — trimming
    // them here would flatten every level below the first into one.
    const tail = rest
      .map(l => (l.trim() ? (/^\s/.test(l) ? l : indent + '  ' + l.trim()) : ''))
      .join('\n');
    return indent + marker + first + (tail ? '\n' + tail : '');
  }).filter(Boolean).join('\n');
  const pad = st.listDepth ? '\n' : '\n\n';
  return pad + rendered + pad;
}

function toMd(node, st) {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.nodeValue.replace(B64_RUN, decodeDiagramBlob).replace(/\s+/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const el = node;
  if (shouldSkip(el)) return '';

  const kids = () => Array.from(el.childNodes).map(n => toMd(n, st)).join('');
  const tag = el.tagName;

  // Confluence info / note / warning / tip panels
  if (el.classList.contains('confluence-information-macro')) {
    const cls = Array.from(el.classList)
      .find(c => c.startsWith('confluence-information-macro-') && !c.endsWith('-icon') && !c.endsWith('-body'));
    const label = (cls || 'confluence-information-macro-note').split('-').pop().toUpperCase();
    const bodyEl = el.querySelector('.confluence-information-macro-body') || el;
    return quoteBlock(Array.from(bodyEl.childNodes).map(n => toMd(n, st)).join(''), label);
  }
  if (el.classList.contains('status-macro')) return '`' + el.textContent.trim() + '`';
  if (el.classList.contains('jira-issue')) {
    const key = el.getAttribute('data-jira-key');
    if (key) return key;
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
    case 'UL': case 'OL':  return listToMd(el, st);
    case 'LI':             return kids();
    case 'TABLE':          return tableToMd(el, st);
    case 'PRE': {
      const params = el.getAttribute('data-syntaxhighlighter-params') || '';
      const brush = (params.match(/brush:\s*([a-z0-9#+_-]+)/i) || [])[1] || '';
      const lang = brush && brush !== 'plain' && brush !== 'text' ? brush : '';
      return `\n\n\`\`\`${lang}\n${el.textContent.replace(/\n+$/, '')}\n\`\`\`\n\n`;
    }
    case 'CODE': case 'TT': {
      const t = el.textContent.trim();
      return t ? '`' + t + '`' : '';
    }
    case 'BLOCKQUOTE':     return quoteBlock(kids(), 'QUOTE');
    case 'STRONG': case 'B': {
      const t = kids().trim();
      return t ? `**${t}**` : '';
    }
    case 'EM': case 'I': {
      const t = kids().trim();
      return t ? `*${t}*` : '';
    }
    case 'DEL': case 'S': case 'STRIKE': {
      const t = kids().trim();
      return t ? `~~${t}~~` : '';
    }
    case 'IMG': {
      const alt = el.getAttribute('alt')
        || el.getAttribute('data-linked-resource-default-alias') || '';
      const w = Number(el.getAttribute('width') || el.width || 0);
      const h = Number(el.getAttribute('height') || el.height || 0);
      // Icons and toggle glyphs are chrome, not content — don't list them.
      if (alt && (w === 0 || w > 120) && (h === 0 || h > 60)) pageImages.push(alt);
      return alt ? `[image: ${alt}] ` : '[image] ';
    }
    case 'TIME':  return el.getAttribute('datetime') || el.textContent.trim();
    case 'A': {
      const text = kids().replace(/\s+/g, ' ').trim();
      const rtype = el.getAttribute('data-linked-resource-type');
      if (rtype === 'userinfo') return '@' + text;
      const rid = el.getAttribute('data-linked-resource-id');
      let href = el.getAttribute('href') || '';

      let pid = null;
      if (rid && (!rtype || rtype === 'page')) pid = rid;
      if (!pid) pid = (href.match(/\/pages\/(\d+)/) || href.match(/pageId=(\d+)/) || [])[1] || null;
      // Placeholder — rewritten to a relative .md path once we know the file set
      if (pid) return `[${text}](confluence://${pid})`;

      const abs = href.startsWith('/') ? origin + href : href;

      // Data Center: /display/SPACE/Page+Title carries no id. Note it by title
      // and let the crawl loop resolve it.
      const disp = href.match(/\/display\/([^/?#]+)\/([^?#]*)/);
      if (disp && (!rtype || rtype === 'page')) {
        try {
          const space = decodeURIComponent(disp[1]);
          const title = decodeURIComponent(disp[2].replace(/\+/g, ' '));
          if (title) {
            titleLinks.push({ space, title, href: abs });
            return `[${text}](conf-title://${titleLinks.length - 1})`;
          }
        } catch (_) { /* malformed encoding — fall through to plain link */ }
      }

      if (!href) return text;
      return text ? `[${text}](${abs})` : '';
    }
    default:
      return kids();
  }
}

function extractDirectPageIds(doc) {
  const ids = new Set();
  doc.querySelectorAll('a[href], a[data-linked-resource-id]').forEach(a => {
    const rtype = a.getAttribute('data-linked-resource-type');
    if (rtype && rtype !== 'page') return;           // skip users, attachments, blogs
    let id = a.getAttribute('data-linked-resource-id');
    if (!id) {
      const href = a.getAttribute('href') || '';
      if (!href.startsWith('/') && !href.startsWith(origin)) return;  // external
      id = (href.match(/\/pages\/(\d+)/) || href.match(/pageId=(\d+)/) || [])[1];
    }
    if (id) ids.add(String(id));
  });
  return [...ids];
}

// Async Jira macros that never finished loading leave this placeholder behind,
// dozens of times per page. The issue key before it is the only useful part.
const JIRA_NOISE = /\s*-\s*Getting issue details\.\.\.\s*STATUS/g;

// ─────────────────────────────────────────────────────────────────────────
// Crawl
// ─────────────────────────────────────────────────────────────────────────
const rootId = detectRootId();
if (!rootId) {
  console.error('[confluence] Could not find a page ID in this URL. ' +
    'Open an actual Confluence page and re-run.');
  return;
}

log(`root page ${rootId} | depth ${CFG.depth} | max ${CFG.maxPages} pages`);

const parser  = new DOMParser();
const visited = new Map();          // id -> page record
const queue   = [{ id: String(rootId), depth: 0 }];
const EXCLUDE_RE = (CFG.excludeTitles || []).map(p => new RegExp(p, 'i'));
let allowedSpaces = null;
let failures = 0;
let oversized = 0;

while (queue.length && visited.size < CFG.maxPages) {
  const { id, depth } = queue.shift();
  if (visited.has(id)) continue;

  let raw;
  try {
    raw = await fetchPage(id);
  } catch (e) {
    failures++;
    warn(`skip ${id}: ${e.message}` + (String(e.message).includes('403') ? ' (no permission)' : ''));
    continue;
  }

  const spaceKey = raw.space && raw.space.key;
  if (allowedSpaces === null) {
    allowedSpaces = CFG.sameSpaceOnly
      ? new Set([spaceKey, ...CFG.extraSpaces].filter(Boolean))
      : null;
  }
  if (allowedSpaces && !allowedSpaces.has(spaceKey)) {
    log(`skip ${id} "${raw.title}" (space ${spaceKey} not in scope)`);
    continue;
  }
  if (depth > 0 && EXCLUDE_RE.some(re => re.test(raw.title))) {
    log(`skip "${raw.title}" (matches excludeTitles)`);
    continue;
  }

  const html = (raw.body && raw.body.view && raw.body.view.value) || '';
  const doc  = parser.parseFromString(`<div id="__root">${html}</div>`, 'text/html');
  const rootEl = doc.getElementById('__root');

  titleLinks = [];
  pageImages = [];
  let markdown = toMd(rootEl, { listDepth: 0, inTable: false })
    .replace(JIRA_NOISE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (depth > 0 && CFG.maxPageTokens && markdown.length / 4 > CFG.maxPageTokens) {
    log(`skip "${raw.title}" (~${Math.round(markdown.length / 4).toLocaleString()} tokens ` +
        `> maxPageTokens ${CFG.maxPageTokens.toLocaleString()})`);
    oversized++;
    continue;
  }

  const pageTitleLinks = titleLinks;

  // Resolve DC title-links to page ids. Only worth the requests if we can still
  // descend — at max depth the links become plain URLs anyway.
  const resolvedIds = [];
  if (CFG.followLinks && depth < CFG.depth) {
    const seenKeys = new Set();
    for (const l of pageTitleLinks) {
      const key = `${l.space}|${l.title}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const rid = await resolveTitle(l.space, l.title);
      if (rid) resolvedIds.push(rid);
    }
  }

  markdown = markdown.replace(/\(conf-title:\/\/(\d+)\)/g, (m, i) => {
    const l = pageTitleLinks[Number(i)];
    if (!l) return '()';
    const rid = titleCache.get(`${l.space}|${l.title}`);
    return rid ? `(confluence://${rid})` : `(${l.href})`;
  });

  const linkIds  = CFG.followLinks ? extractDirectPageIds(rootEl) : [];
  const childIds = CFG.followChildren && raw.children && raw.children.page
    ? (raw.children.page.results || []).map(c => String(c.id))
    : [];
  const ancestors = raw.ancestors || [];
  const parentId  = ancestors.length ? String(ancestors[ancestors.length - 1].id) : null;

  // _links.webui is authoritative for both DC (/display/...) and Cloud (/spaces/...)
  const webui = raw._links && raw._links.webui;
  const pageUrl = webui
    ? ((raw._links.base || base) + webui)
    : `${base}/pages/viewpage.action?pageId=${id}`;

  visited.set(id, {
    id,
    title:   raw.title,
    space:   spaceKey,
    url:     pageUrl,
    version: raw.version ? raw.version.number : null,
    updated: raw.version ? raw.version.when : null,
    parent:  parentId,
    depth,
    // kept apart: sub-pages are part of this design item, references are not
    links:    [...new Set([...linkIds, ...resolvedIds])].filter(l => !childIds.includes(l)),
    children: [...new Set(childIds)],
    images:   [...new Set(pageImages)],
    markdown,
  });

  log(`[${visited.size}/${CFG.maxPages}] d${depth} ${raw.title} (${markdown.length.toLocaleString()} chars` +
      (resolvedIds.length ? `, +${resolvedIds.length} title links` : '') + ')');

  if (depth < CFG.depth) {
    for (const next of [...childIds, ...linkIds, ...resolvedIds]) {
      if (!visited.has(next) && !queue.some(q => q.id === next)) {
        queue.push({ id: next, depth: depth + 1 });
      }
    }
  }
  await sleep(CFG.delayMs);
}

if (!visited.size) {
  console.error('[confluence] Nothing extracted. If every page 401/403d, your session may have ' +
    'expired — reload the page and re-run.');
  return;
}

// ─────────────────────────────────────────────────────────────────────────
// Output helpers
// ─────────────────────────────────────────────────────────────────────────
const num = n => n.toLocaleString('en-US');
const estTokens = s => Math.round(s.length / 4);

const slugify = (t, limit = 60) =>
  t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
   .slice(0, limit).replace(/-+$/, '') || 'untitled';

const SUMMARY_SKIP = ['#', '>', '|', '```', '---', '- ', '* ', '[image'];
function firstSentence(body, limit = 170) {
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line || SUMMARY_SKIP.some(p => line.startsWith(p))) continue;
    const clean = line
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*`_]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length < 20) continue;
    return clean.length > limit ? clean.slice(0, limit - 1).trimEnd() + '…' : clean;
  }
  return '';
}

async function downloadText(name, text, mime = 'text/plain;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  await sleep(250);            // sequential, or Edge silently drops downloads
}

// ─────────────────────────────────────────────────────────────────────────
// Emit
// ─────────────────────────────────────────────────────────────────────────
const pages = [...visited.values()];
const root  = visited.get(String(rootId)) || pages[0];
const stamp = new Date().toISOString();
const day   = stamp.slice(0, 10);
const rootSlug = slugify(root.title, 50);

const header = { base, root: root.id, rootTitle: root.title, generated: stamp, pages: pages.length };

// The bundle is always built — it is also the clipboard payload.
const parts = [`<!--CONFLUENCE-BUNDLE ${JSON.stringify(header)}-->`, ''];
for (const p of pages) {
  const meta = {
    id: p.id, title: p.title, space: p.space, url: p.url,
    version: p.version, updated: p.updated, parent: p.parent,
    depth: p.depth, links: p.links, children: p.children, images: p.images,
  };
  parts.push(`<!--CONFLUENCE-PAGE ${JSON.stringify(meta)}-->`);
  parts.push(`# ${p.title}`, '', p.markdown, '');
}
const bundle = parts.join('\n');
window.__CONFLUENCE_BUNDLE__ = bundle;

log('─'.repeat(56));

// Hitting a cap means the crawl stopped mid-queue: the result is not just
// large, it's arbitrary — you got whatever BFS reached first. Say so loudly.
if (visited.size >= CFG.maxPages && queue.length) {
  warn(`STOPPED AT THE ${CFG.maxPages}-PAGE CAP with ${queue.length} page(s) still queued.\n` +
       `  The bundle is incomplete AND depends on crawl order. Lower "depth" rather than\n` +
       `  raising maxPages — at depth 1 this page needs ~41 pages and no cap is reached.`);
}
if (resolutions >= CFG.maxResolutions) {
  warn(`hit the ${CFG.maxResolutions} title-lookup cap — some links stayed as plain URLs ` +
       `instead of becoming relative file links.`);
}
if (oversized) log(`${oversized} page(s) skipped for exceeding maxPageTokens`);

if (CFG.output === 'files') {
  // Produce the finished tree here, so the other machine needs no tooling.
  // Flat layout: browsers strip subdirectories from download filenames.
  // Filenames come from the page title. The id is appended only when two pages
  // slugify to the same thing, so names stay readable and stay unique.
  const byId = new Map(pages.map(p => [p.id, p]));
  const slugCount = new Map();
  for (const p of pages) {
    const s = slugify(p.title);
    slugCount.set(s, (slugCount.get(s) || 0) + 1);
  }
  for (const p of pages) {
    const s = slugify(p.title);
    p.filename = slugCount.get(s) > 1 ? `${s}-${p.id}.md` : `${s}.md`;
  }

  // Who links to whom — the reverse edges aren't derivable from a single page.
  const backlinks = new Map();
  for (const p of pages) {
    for (const l of [...(p.links || []), ...(p.children || [])]) {
      const id = String(l);
      if (!byId.has(id) || id === p.id) continue;
      if (!backlinks.has(id)) backlinks.set(id, new Set());
      backlinks.get(id).add(p.id);
    }
  }

  const relationshipBlock = p => {
    const link = q => `- [${q.title}](./${q.filename})`;
    const out = [];
    const parent = p.parent && byId.get(String(p.parent));
    if (parent && parent.id !== p.id) out.push(`**Parent:** [${parent.title}](./${parent.filename})`, '');
    const kids = (p.children || []).map(String).filter(i => byId.has(i) && i !== p.id).map(i => byId.get(i));
    if (kids.length) out.push('**Sub-pages:**', ...kids.map(link), '');
    const refs = (p.links || []).map(String).filter(i => byId.has(i) && i !== p.id).map(i => byId.get(i));
    if (refs.length) out.push('**References:**', ...refs.map(link), '');
    const back = [...(backlinks.get(p.id) || [])].filter(i => i !== p.id).map(i => byId.get(i))
      .sort((a, b) => a.title.localeCompare(b.title));
    if (back.length) out.push('**Referenced by:**', ...back.map(link), '');
    return out.length ? ['', '---', '', '## Page relationships', '', ...out].join('\n') : '';
  };
  const resolve = md => md.replace(/\(confluence:\/\/(\d+)\)/g, (_, pid) =>
    byId.has(pid) ? `(./${byId.get(pid).filename})`
                  : `(${base}/pages/viewpage.action?pageId=${pid})`);

  for (const p of pages) {
    p.body = resolve(p.markdown);
    p.tokens = estTokens(p.body);
    p.summary = firstSentence(p.body);
  }

  const tree = new Map();
  for (const p of pages) {
    const key = p.parent && byId.has(p.parent) && p.parent !== p.id ? p.parent : '__root__';
    if (!tree.has(key)) tree.set(key, []);
    tree.get(key).push(p);
  }
  for (const g of tree.values()) g.sort((a, b) => a.title.localeCompare(b.title));

  const total = pages.reduce((s, p) => s + p.tokens, 0);
  const idx = [
    `# Confluence index — ${root.title}`, '',
    `Source: ${base} · exported ${day} · ${pages.length} pages · ~${num(total)} tokens total`, '',
    '**How to use this file:** read the summaries below, then open only the pages you ' +
    'need with your file reader. Do not load every page. Each page links to related ' +
    'pages by relative path — follow those the same way.', '',
    '## Pages', '',
  ];
  const seen = new Set();
  const emit = (p, d) => {
    if (seen.has(p.id)) return;
    seen.add(p.id);
    const pad = '  '.repeat(d);
    const imgs = (p.images || []).length;
    idx.push(`${pad}- **[${p.title}](./${p.filename})** — ~${num(p.tokens)} tok` +
             (imgs ? ` · ${imgs} image${imgs > 1 ? 's' : ''} not captured` : '') +
             (p.summary ? `  \n${pad}  ${p.summary}` : ''));
    for (const c of tree.get(p.id) || []) emit(c, d + 1);
  };
  emit(root, 0);
  for (const p of tree.get('__root__') || []) emit(p, 0);
  for (const p of pages) emit(p, 0);

  idx.push('', '## Full page list', '', '| Page | File | Tokens | Updated |', '|---|---|---|---|');
  for (const p of [...pages].sort((a, b) => b.tokens - a.tokens)) {
    idx.push(`| ${p.title} | [${p.filename}](./${p.filename}) | ${num(p.tokens)} | ${String(p.updated || '').slice(0, 10)} |`);
  }

  log(`downloading ${pages.length + 1} files — click "Allow" if Edge asks about multiple downloads`);
  await downloadText('INDEX.md', idx.join('\n') + '\n', 'text/markdown;charset=utf-8');

  for (const p of pages) {
    const front = [
      '---',
      `title: ${p.title}`,
      `confluence_id: ${p.id}`,
      `space: ${p.space || ''}`,
      `url: ${p.url || ''}`,
      `version: ${p.version ?? ''}`,
      `updated: ${p.updated || ''}`,
      ...((p.images || []).length ? [`images_not_captured: ${p.images.join('; ')}`] : []),
      '---', '', `# ${p.title}`, '', '',
    ].join('\n');
    await downloadText(p.filename, front + p.body + '\n' + relationshipBlock(p),
                       'text/markdown;charset=utf-8');
  }

  log(`done: ${pages.length + 1} files, ~${num(total)} tokens total`);
  if (failures) log(`${failures} page(s) skipped (permissions or deleted)`);
  log('next on THIS machine:');
  log('  1. open Downloads, select INDEX.md + the page files');
  log(`  2. right-click → Compress to ZIP → name it confluence-${rootSlug}.zip`);
  log('  3. email the zip; unzip into the repo as confluence/ on the NC Laptop');
} else {
  const name = `confluence-${rootSlug}-${day}.${CFG.extension}`;
  await downloadText(name, bundle);
  log(`done: ${pages.length} pages, ${num(bundle.length)} chars, ~${num(estTokens(bundle))} tokens`);
  if (failures) log(`${failures} page(s) skipped (permissions or deleted)`);
  if (resolutions) log(`${resolutions} title→id lookups (${titleCache.size} cached)`);
  log(`saved: ${name}`);
  log('next: email that file, then on the NC Laptop run');
  log('  node split-bundle.js "<path to the attachment>"');
  log('');
  log('if attachments are blocked, run this to put it on the clipboard');
  log('and paste it into the email body instead:');
  log('  copy(__CONFLUENCE_BUNDLE__)');
}
})();
