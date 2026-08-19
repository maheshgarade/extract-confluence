# Confluence → Cline, across the Sandbox/NC gap

Pulls a Confluence design doc **and every page it links to** into a small
Markdown tree that Cline reads on demand. Replaces the "save as PDF, email it,
then discover it links to four other pages" loop.

Nothing is installed on the Sandbox — the extractor is JavaScript pasted into
the Edge console, which is all that machine allows.

## The two machines

| | **Sandbox** (aka Citrix) | **NC Laptop** |
|---|---|---|
| Has | Confluence, Edge, mailbox | the code repo, Cline, install rights |
| Allows | browser + F12 console only, no installs | anything |
| Runs | `extract-confluence.js` (pasted into Edge) | `split-bundle.js` (Node) |

```
  SANDBOX (Citrix)                EMAIL                NC LAPTOP
  Confluence + Edge + mailbox   (unchanged)         Cline + the repo
  ───────────────────────                           ─────────────────
  paste script in F12     ──▶  one .txt attachment ──▶ node split-bundle.js
  → lands in Downloads         (was: N× PDF)          → confluence/ in repo
  → attach from there
```

Because Edge and the mailbox are both inside the Citrix session, the exported
file never has to cross the Citrix boundary before you send it — you attach it
from the Sandbox's own Downloads folder, exactly like you do with PDFs today.
The email step is completely unchanged; only the attachment type differs.

## Why this beats emailing PDFs

| | PDF per page | This |
|---|---|---|
| Linked pages | you export each one by hand, or lose them | followed automatically, one export |
| Emails per design doc | one per page, or a fat multi-attachment mail | one |
| Attachment size, 12 pages | several MB | ~60 KB |
| Tokens for a 20-page doc | ~25–40k | ~10–15k stored, ~4–8k actually read |
| Tables | flattened into unparseable whitespace | real pipe tables |
| Re-sync after an edit | redo the whole manual loop | re-run, ~30 seconds |

The fourth row is the real win. Cline opens `INDEX.md` (~1–2k tokens), picks the
two or three pages that matter, and follows `[Auth Flow](./222-auth-flow.md)`
links itself. You stop being the retrieval layer.

---

## Before anything else: two checks on the Sandbox (5 minutes)

Do these before investing time. Either one can veto the whole approach.

**1. Is F12 available?** Open Confluence in Edge on the Sandbox and press `F12`.
If DevTools is disabled by Group Policy, stop — we'd need the browser-extension
route instead.

**2. Does the REST API answer?** In the Console, type `allow pasting` + Enter
(one-time Edge anti-scam gate), then paste this one-liner on any Confluence page:

```js
fetch(location.origin + '/wiki/rest/api/content/' + location.pathname.match(/\/pages\/(\d+)/)[1] + '?expand=body.view', {credentials:'same-origin'}).then(r => console.log(r.status, r.ok ? 'REST OK' : 'BLOCKED'))
```

`200 REST OK` means everything here works. A `401`/`403` means your instance
restricts REST for regular users, and we fall back to scraping the rendered page.

---

## Step 1 — extract (Sandbox, in Edge)

1. Open the **root** design-doc page in Edge.
2. `F12` → **Console** → paste all of [`extract-confluence.js`](extract-confluence.js) → Enter.
3. Watch the log. A `.txt` file lands in the Sandbox's Downloads folder.

```
[confluence] root page 111 | depth 2 | max 60 pages
[confluence] [1/60] d0 Payment Service Design (14,204 chars)
[confluence] [2/60] d1 Auth Flow (6,881 chars)
...
[confluence] done: 12 pages, 61,004 chars, ~15,251 tokens
```

**First real run: set `depth: 0`.** That exports just the page you're on, so you
can eyeball the Markdown quality before crawling 60 pages. Then raise it to 2.

**Re-running without pasting again:** DevTools → **Sources** → **Snippets** →
New snippet → paste once → `Ctrl+Enter` runs it. Snippets persist across browser
restarts in the Citrix profile, so future exports are two clicks. Nothing is
installed.

### Tuning

Edit the `CFG` block at the top:

| Setting | Default | Notes |
|---|---|---|
| `depth` | `1` | **Leave this at 1.** See below. 0 = this page only. |
| `maxPages` | `80` | Hard stop so one stray link can't pull in a whole space. |
| `maxPageTokens` | `25000` | Skip individual pages bigger than this. One 45k-token page costs more than everything else combined. |
| `excludeTitles` | `['\\[Deprecated\\]']` | Case-insensitive regex list, matched against page titles. |
| `sameSpaceOnly` | `true` | Ignores pages outside the root page's space. |
| `extraSpaces` | `[]` | e.g. `['ARCH','PLATFORM']` to widen scope. |
| `followChildren` | `true` | Child pages in the page tree. |
| `followLinks` | `true` | Pages linked from the body text. |
| `resolveTitleLinks` | `true` | **Data Center only, important.** DC renders internal links as `/display/SPACE/Page+Title` with no page id. Without this, most links on a DC page are neither followed nor turned into relative file links. Costs one extra request per unique title, cached for the run. |
| `maxResolutions` | `400` | Cap on those title lookups. |
| `dropTableRows` | `['history log', 'other incoming links']` | Table rows whose first cell matches are dropped — changelog and back-reference noise. Add your own row labels here. |
| `output` | `'bundle'` | `'bundle'` = one file to email. `'files'` = finished folder, see Option B. |
| `extension` | `'txt'` | Bundle mode. `.txt` survives mail filters that quarantine `.md`. |

### Why depth 1, not 2

Measured on `Blue -DI-CPQ-CS-001-05 Apply a Discount`:

| | depth 1 | depth 2 |
|---|---|---|
| Pages | ~41 | 60 — **cap hit, queue not empty** |
| Tokens | ~168k | ~320k |
| Second-hop pages | — | 19 pages, **47% of the bundle** |
| Title lookups | 33 | 400 — **cap hit** |
| Root's 42 links captured | 40 | 40 |

Depth 2 adds nothing to the root page's own coverage — both capture 40 of 42 —
while nearly doubling the size. What it *does* add is the references of your
references: `Quote Validations` (47k tokens), `Create Service Request` (44k),
`Accept or Decline Ticket` (23k). That's 36% of the bundle on three pages
unrelated to discounts.

Worse, depth 2 hits both caps, so the crawl stops mid-queue: you get whatever BFS
reached first, which is incomplete *and* order-dependent. Depth 1 completes, so
it's reproducible.

**To go deeper on one referenced page, re-run the extractor with that page as the
root.** That beats trying to capture the whole graph in one pass.

The script now warns loudly in the console if either cap is reached.

### Notes for Confluence Data Center

This runs against DC (`confluence-datacenter.du.ae`) as well as Cloud. Three DC
specifics are handled:

- **Title links.** DC's `/display/SPACE/Page+Title` links carry no page id, so
  they're resolved to ids via the search API before crawling. On a link-heavy
  design page this is the difference between following ~9 links and ~40.
- **Page URLs** come from the API's own `_links.webui`, so the `url` in each
  page's front matter is a real, clickable DC link.
- **draw.io macros** dump a ~1,000-character base64 config blob into the page
  text. That's decoded far enough to keep the diagram's name and the rest is
  discarded — `[diagram: Discounts on Review step]` instead of ~270 tokens of
  noise.

---

## Step 2 — get it to the NC Laptop (pick one)

### Option A — one `.txt` attachment (default, start here)

Attach the file from the Sandbox's Downloads and mail it to yourself, exactly as
you do with PDFs. On the NC Laptop:

```bash
node split-bundle.js "C:/Users/maga0721/Downloads/confluence-payment-service-design-2026-08-13.txt"
```

Lowest risk — `.txt` is almost never filtered. Needs Node 18+ on the NC Laptop,
which you have.

The `.txt` is only the **transport** format — one file is easy to email. The
splitter turns it into the real deliverable:

```
confluence/
  INDEX.md                                            <- read first
  pages/blue-di-cpq-cs-001-05-apply-a-discount.md
  pages/blue-di-cpq-cs-001-view-group-offering-configuration-page.md
  pages/blue-cpq-msg064.md
```

Filenames come from the page title. The Confluence id is appended only when two
pages slugify identically, so names stay readable and stay unique — and
`confluence_id` is always in the front matter, so nothing is lost.

Each page carries:

- **YAML front matter** — title, `confluence_id`, space, url, version, updated,
  and `images_not_captured` when visuals were dropped.
- **Inline links rewritten** to `./other-page.md`. Pages outside the crawl keep
  their real Confluence URL so you can still click through.
- **A `## Page relationships` block** giving the graph in both directions:

  ```markdown
  ## Page relationships

  **Parent:** [Blue -DI-CPQ-CS-001 View Group Offering Configuration Page](./blue-di-cpq-cs-001-view-group-offering-configuration-page.md)

  **Sub-pages:**
  - [Blue -DI-CPQ-CS-001-06 Summary tab](./blue-di-cpq-cs-001-06-summary-tab.md)

  **References:**
  - [Blue -CPQ-MSG064](./blue-cpq-msg064.md)

  **Referenced by:**
  - [Blue -DI-CPQ-CS-AP-001 Apply a Card Discount](./blue-di-cpq-cs-ap-001-apply-a-card-discount.md)
  ```

**Referenced by** is the edge an LLM cannot derive on its own — it answers "what
depends on this page", which is what you need when changing behaviour. Sub-pages
(part of this design item) are kept separate from references (cross-links to
other design items), because they mean different things.

### Option B — a zip, no tooling anywhere

Set `output: 'files'` in `CFG`. The script downloads the finished folder as
separate files (Edge asks once to allow multiple downloads). In the Sandbox's
Downloads: select them → right-click → **Compress to ZIP** → email that. On the
NC Laptop, unzip into the repo as `confluence/`. No Node, no scripts.

Fallback if Node is ever unavailable. Tradeoff: mail filters block `.zip` more
often than `.txt`.

### Option C — no attachment at all

If attachments are the problem, run this in the console after the export:

```
copy(__CONFLUENCE_BUNDLE__)
```

`copy()` is a built-in DevTools function; it puts the whole bundle on the
clipboard. Since Outlook is inside the same Citrix session, paste it straight
into the email body — it's plain text. On the NC Laptop, save the body as a
`.txt` and run `split-bundle.js` on it.

---

## Step 3 — point Cline at it (NC Laptop)

With `confluence/` in the repo, open a Cline task with:

```
@confluence/INDEX.md
```

Drop [`.clinerules`](.clinerules) in the repo root — it tells Cline to start
from the index and follow relative links instead of asking you for more exports.

Do **not** `@`-mention the whole `confluence/` folder. That loads every page and
throws away the entire point.

---

## Re-syncing

Re-run step 1 on the Sandbox, email, re-run step 2 on the NC Laptop. About 30
seconds of work plus the email. Use `--clean` on `split-bundle.js` if pages were
deleted upstream. If you commit `confluence/` to git, the diff shows exactly what
changed in the design doc since last time — something PDFs never gave you.

---

## Limitations, honestly

- **Visual content doesn't come through**, but it matters less than you'd expect.
  Checked against a PDF export of a real page (`Blue -DI-CPQ-CS-001-05 Apply a
  Discount`), the images fall into three groups:

  | Type | What happens | Impact |
  |---|---|---|
  | Annotated UI screenshots (most draw.io macros here) | The numbered "Layout Description" table that follows survives intact — row 8 describes callout 8 in the picture. That table *is* the legend. | **Low** — semantics preserved, only pixel layout lost |
  | True diagrams (e.g. `LC Discount.png`, an 8-state lifecycle machine) | Reduced to `[image: LC Discount.png]`. Nearby tables cover most transitions, but terminal states visible only in the picture are lost. | **Medium** — send that one screenshot alongside |
  | Icons, toggles, buttons (32×32, 40×40) | Dropped | **None** |

  Pages with dropped visuals list them in an `images_not_captured:` front-matter
  field and are flagged in `INDEX.md` as "N images not captured", so you can see
  at a glance which pages might need a screenshot emailed with them.
- **Attachments aren't downloaded** — links to them are dropped.
- **Restricted pages** are skipped with a `403` note in the log rather than
  failing the run. If a page you expected is missing, check the log.
- **Comments are excluded** by design; usually noise for an LLM.
- **The Confluence session must be live.** If everything 401s, reload the tab
  and re-run.
- **If F12 is disabled by policy on the Sandbox**, none of this runs — check first.
- Large tables with merged cells flatten to a best-effort grid.

## Files

| File | Runs where | Purpose |
|---|---|---|
| [`extract-confluence.js`](extract-confluence.js) | Sandbox, Edge console | Crawls the page graph, converts to Markdown, downloads the result |
| [`split-bundle.js`](split-bundle.js) | NC Laptop, Node | Splits the bundle into `confluence/` + builds `INDEX.md` |
| [`.clinerules`](.clinerules) | NC Laptop, Cline reads it | Teaches Cline index-first retrieval |

> Note: `python` on the NC Laptop is a broken install with no stdlib, and the
> 3.13 the `py` launcher advertises points at a missing exe. That's why the
> splitter is Node. Unrelated to this tool, but it will bite you elsewhere.
