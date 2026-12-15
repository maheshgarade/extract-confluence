#!/usr/bin/env node
/**
 * Split a Confluence bundle (produced by extract-confluence.js in the browser)
 * into a token-efficient Markdown tree that an AI assistant can read lazily.
 *
 *   node split-bundle.js "C:/Users/you/Downloads/confluence-foo-2026-08-13.md"
 *
 * Produces:
 *
 *   confluence/
 *     INDEX.md                      <- read this first, ~1-2k tokens
 *     pages/12345-payment-design.md
 *     pages/12346-auth-flow.md
 *
 * Cross-page links inside the Markdown are rewritten to relative file paths, so
 * The assistant follows them by reading the next file instead of asking you for another
 * PDF export. Pages outside the crawl scope keep their real Confluence URL so
 * you can still click through.
 *
 * No dependencies. Node 18+.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const PAGE_MARKER = /^<!--CONFLUENCE-PAGE (\{.*\})-->$/gm;
const BUNDLE_MARKER = /^<!--CONFLUENCE-BUNDLE (\{.*\})-->$/m;
const LINK_PLACEHOLDER = /\(confluence:\/\/(\d+)\)/g;

const SKIP_SUMMARY_PREFIXES = ['#', '>', '|', '```', '---', '- ', '* ', '[image'];

const die = msg => { console.error(`error: ${msg}`); process.exit(1); };
const num = n => n.toLocaleString('en-US');

function slugify(text, limit = 60) {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.slice(0, limit).replace(/-+$/, '') || 'untitled';
}

/** Rough but consistent: ~4 chars per token for English prose + code. */
const estTokens = text => Math.round(text.length / 4);

/** Cheap one-line summary: the first real paragraph, trimmed. */
function firstSentence(body, limit = 170) {
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line || SKIP_SUMMARY_PREFIXES.some(p => line.startsWith(p))) continue;
    const clean = line
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')   // unwrap links
      .replace(/[*`_]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length < 20) continue;
    return clean.length > limit ? clean.slice(0, limit - 1).trimEnd() + '\u2026' : clean;
  }
  return '';
}

function parseBundle(text) {
  const bundleMatch = text.match(BUNDLE_MARKER);
  if (!bundleMatch) {
    die('no <!--CONFLUENCE-BUNDLE--> header found. ' +
        'Is this a file produced by extract-confluence.js?');
  }
  const header = JSON.parse(bundleMatch[1]);

  const marks = [...text.matchAll(PAGE_MARKER)];
  if (!marks.length) die('bundle contains no pages.');

  return [header, marks.map((m, i) => {
    const start = m.index + m[0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
    const meta = JSON.parse(m[1]);
    // Drop the leading "# Title" line; the front matter carries the title.
    meta.body = text.slice(start, end).trim().replace(/^#\s+.*\n?/, '').trim();
    meta.id = String(meta.id);
    return meta;
  })];
}

function buildIndex(header, pages, byId) {
  const rootId = String(header.root || '');
  const total = pages.reduce((s, p) => s + p.tokens, 0);

  const children = new Map();
  for (const p of pages) {
    const parent = p.parent != null ? String(p.parent) : null;
    const key = parent && byId.has(parent) && parent !== p.id ? parent : '__root__';
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(p);
  }
  for (const group of children.values()) {
    group.sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()));
  }

  const lines = [
    `# Confluence index \u2014 ${header.rootTitle || 'export'}`,
    '',
    `Source: ${header.base || ''} \u00b7 exported ${(header.generated || '').slice(0, 10)}` +
      ` \u00b7 ${pages.length} pages \u00b7 ~${num(total)} tokens total`,
    '',
    '**How to use this file:** read the summaries below, then open only the pages you ' +
      'need with your file reader. Do not load every page. Each page links to related ' +
      'pages by relative path \u2014 follow those the same way.',
    '',
    '## Pages',
    '',
  ];

  const seen = new Set();
  const emit = (page, depth) => {
    if (seen.has(page.id)) return;
    seen.add(page.id);
    const pad = '  '.repeat(depth);
    const imgs = (page.images || []).length;
    lines.push(
      `${pad}- **[${page.title}](${page.path})** \u2014 ~${num(page.tokens)} tok` +
      (imgs ? ` \u00b7 ${imgs} image${imgs > 1 ? 's' : ''} not captured` : '') +
      (page.summary ? `  \n${pad}  ${page.summary}` : '')
    );
    for (const child of children.get(page.id) || []) emit(child, depth + 1);
  };

  if (byId.has(rootId)) emit(byId.get(rootId), 0);
  for (const p of children.get('__root__') || []) emit(p, 0);
  for (const p of [...pages].sort((a, b) => a.title.localeCompare(b.title))) emit(p, 0);

  lines.push('', '## Full page list', '', '| Page | File | Tokens | Updated |', '|---|---|---|---|');
  for (const p of [...pages].sort((a, b) => b.tokens - a.tokens)) {
    lines.push(`| ${p.title} | [${p.filename}](${p.path}) | ${num(p.tokens)} | ${String(p.updated || '').slice(0, 10)} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function main() {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.includes('-h') || argv.includes('--help')) {
    console.log('usage: node split-bundle.js <bundle.md> [-o outdir] [--doc] [--clean]');
    process.exit(argv.length ? 0 : 1);
  }

  let bundlePath = null, outDir = 'confluence', clean = false, perDoc = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o' || a === '--out') outDir = argv[++i];
    else if (a === '--clean') clean = true;
    else if (a === '--doc') perDoc = true;
    else if (!bundlePath) bundlePath = a;
  }

  const src = path.resolve(bundlePath);
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) die(`no such file: ${src}`);

  const [header, pages] = parseBundle(fs.readFileSync(src, 'utf8').replace(/^\uFEFF/, ''));

  // --doc: each design item gets its own subfolder under the library root, and
  // the library root gets an index of design items. Without this, a second
  // export silently overwrites the first bundle's INDEX.md and orphans its pages.
  const libraryRoot = perDoc ? path.resolve(outDir) : null;
  const outAbs = perDoc
    ? path.join(libraryRoot, slugify(header.rootTitle || 'design-item', 80))
    : path.resolve(outDir);
  const pagesDir = path.join(outAbs, 'pages');
  fs.mkdirSync(pagesDir, { recursive: true });

  // Pass 1: assign filenames so links can be resolved in pass 2.
  // Names come from the page title; the id is appended only on collision.
  const byId = new Map(pages.map(p => [p.id, p]));
  const slugCount = new Map();
  for (const p of pages) {
    const s = slugify(p.title);
    slugCount.set(s, (slugCount.get(s) || 0) + 1);
  }
  for (const p of pages) {
    const s = slugify(p.title);
    p.filename = slugCount.get(s) > 1 ? `${s}-${p.id}.md` : `${s}.md`;
    p.path = `pages/${p.filename}`;
  }

  // Reverse edges — not derivable from any single page.
  const backlinks = new Map();
  for (const p of pages) {
    for (const l of [...(p.links || []), ...(p.children || [])]) {
      const id = String(l);
      if (!byId.has(id) || id === p.id) continue;
      if (!backlinks.has(id)) backlinks.set(id, new Set());
      backlinks.get(id).add(p.id);
    }
  }

  const wikiBase = (header.base || '').replace(/\/+$/, '');

  // Pass 2: rewrite links, add front matter, write files.
  const written = new Set();
  for (const p of pages) {
    const body = p.body.replace(LINK_PLACEHOLDER, (_, pid) =>
      byId.has(pid) ? `(./${byId.get(pid).filename})`
                    : `(${wikiBase}/pages/viewpage.action?pageId=${pid})`);

    p.tokens = estTokens(body);
    p.summary = firstSentence(body);

    const front = [
      '---',
      `title: ${p.title}`,
      `confluence_id: ${p.id}`,
      `space: ${p.space || ''}`,
      `url: ${p.url || ''}`,
      `version: ${p.version ?? ''}`,
      `updated: ${p.updated || ''}`,
      ...((p.images || []).length ? [`images_not_captured: ${p.images.join('; ')}`] : []),
      '---',
      '',
      `# ${p.title}`,
      '',
      '',
    ].join('\n');

    const link = q => `- [${q.title}](./${q.filename})`;
    const rel = [];
    const parent = p.parent && byId.get(String(p.parent));
    if (parent && parent.id !== p.id) rel.push(`**Parent:** [${parent.title}](./${parent.filename})`, '');
    const kids = (p.children || []).map(String)
      .filter(id => byId.has(id) && id !== p.id).map(id => byId.get(id));
    if (kids.length) rel.push('**Sub-pages:**', ...kids.map(link), '');
    const refs = (p.links || []).map(String)
      .filter(id => byId.has(id) && id !== p.id).map(id => byId.get(id));
    if (refs.length) rel.push('**References:**', ...refs.map(link), '');
    const back = [...(backlinks.get(p.id) || [])].filter(id => id !== p.id).map(id => byId.get(id))
      .sort((a, b) => a.title.localeCompare(b.title));
    if (back.length) rel.push('**Referenced by:**', ...back.map(link), '');
    const tail = rel.length
      ? ['', '---', '', '## Page relationships', '', ...rel].join('\n')
      : '';

    fs.writeFileSync(path.join(pagesDir, p.filename), front + body + '\n' + tail, 'utf8');
    written.add(p.filename);
  }

  const indexText = buildIndex(header, pages, byId);
  fs.writeFileSync(path.join(outAbs, 'INDEX.md'), indexText, 'utf8');

  const stale = fs.readdirSync(pagesDir).filter(f => f.endsWith('.md') && !written.has(f));
  if (stale.length) {
    if (clean) {
      for (const f of stale) fs.unlinkSync(path.join(pagesDir, f));
      console.log(`removed ${stale.length} stale page file(s)`);
    } else {
      console.log(`note: ${stale.length} file(s) in ${pagesDir} are not in this bundle ` +
                  `(left in place; use --clean to remove)`);
    }
  }

  const total = pages.reduce((s, p) => s + p.tokens, 0);
  console.log(`wrote ${pages.length} pages to ${outAbs}`);
  console.log(`  INDEX.md          ~${num(estTokens(indexText))} tokens`);
  console.log(`  pages/ (total)    ~${num(total)} tokens`);

  if (perDoc) {
    const n = buildLibraryIndex(libraryRoot);
    console.log(`\nlibrary index rebuilt: ${n} design item(s) in ${libraryRoot}`);
    console.log(`\nIn your AI assistant, start with:  @${path.basename(libraryRoot)}/INDEX.md`);
  } else {
    console.log(`\nIn your AI assistant, start with:  @${path.basename(outAbs)}/INDEX.md`);
  }
}

/**
 * Rebuild the library root's INDEX.md by scanning subfolders for a per-doc
 * INDEX.md and reading its header lines. No extra state file to keep in sync —
 * the per-doc index is already the source of truth.
 */
function buildLibraryIndex(root) {
  const docs = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const idx = path.join(root, entry.name, 'INDEX.md');
    if (!fs.existsSync(idx)) continue;
    const text = fs.readFileSync(idx, 'utf8');
    const title = (text.match(/^#\s+Confluence index\s+—\s+(.+)$/m) || [])[1] || entry.name;
    const meta = text.match(/^Source:\s*(\S+)\s*·\s*exported\s*(\S+)\s*·\s*(\d+)\s*pages\s*·\s*~([\d,]+)\s*tokens/m) || [];
    // first bullet under "## Pages" is the root page's summary line
    const summary = (text.match(/^## Pages\n\n- \*\*\[[^\]]+\]\([^)]+\)\*\*[^\n]*\n\s{2}(.+)$/m) || [])[1] || '';
    docs.push({
      folder: entry.name,
      title: title.trim(),
      exported: meta[2] || '',
      pages: Number(meta[3] || 0),
      tokens: Number((meta[4] || '0').replace(/,/g, '')),
      summary: summary.trim(),
    });
  }
  docs.sort((a, b) => a.title.localeCompare(b.title));

  const totalTok = docs.reduce((s, d) => s + d.tokens, 0);
  const lines = [
    '# Confluence design docs — library',
    '',
    `${docs.length} design item${docs.length === 1 ? '' : 's'} · ` +
      `${docs.reduce((s, d) => s + d.pages, 0)} pages · ~${num(totalTok)} tokens total`,
    '',
    '**How to use this file:** pick the ONE design item below that matches the',
    'question, open its `INDEX.md`, then open only the pages that index points you',
    'to. Never load a whole design item, and never load more than one at a time.',
    '',
  ];
  for (const d of docs) {
    lines.push(`## [${d.title}](${d.folder}/INDEX.md)`, '');
    if (d.summary) lines.push(d.summary, '');
    lines.push(`\`${d.folder}/\` · ${d.pages} pages · ~${num(d.tokens)} tokens · exported ${d.exported}`, '');
  }
  fs.writeFileSync(path.join(root, 'INDEX.md'), lines.join('\n'), 'utf8');
  return docs.length;
}

main();
