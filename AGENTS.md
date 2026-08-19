# AGENTS.md — Extract Confluence

Orientation for an AI agent working on **this tooling project**. If you are
instead trying to *read* exported design docs, you want the rules at
`~/Documents/Cline/Rules/confluence-design-docs.md`, not this file.

---

## What this project is

A two-stage pipeline that moves Confluence design documentation to a machine
that cannot reach Confluence, as Markdown an LLM can retrieve from cheaply.

It replaces a manual loop: export page as PDF → email it → discover it links to
four other pages → repeat. PDF also destroys tables and the link graph.

## The constraints that shaped every decision

Do not "improve" the design without understanding these. They are hard limits,
not preferences.

| Constraint | Consequence |
|---|---|
| **Sandbox (Citrix)** has Confluence + Edge + mailbox. **No installs permitted.** | Stage 1 must be pure browser JavaScript, pasted into F12 or saved as a DevTools Snippet. No npm, no extension, no CLI. |
| **NC Laptop** has the repos, Cline, Node. **No Confluence access.** | Stage 2 runs here. Output must be self-contained — no live lookups. |
| The only channel between them is **manual email**, and it cannot change. | One file must cross, by hand. Never propose automating the send. |
| **No API token, no server access.** | Stage 1 authenticates via the existing browser session cookie, same-origin. |
| **Python is broken on the NC Laptop.** Both installs are gutted; `python --version` lies (it succeeds without stdlib). | All local tooling is Node. Do not write Python here. |

## Architecture

```
extract-confluence.js     Stage 1. Runs in the Edge console on the Sandbox.
      |                   Crawls the page graph via Confluence REST (session
      |                   cookie), converts HTML to Markdown, downloads ONE
      |                   bundle file.
      |  (bundle .txt, carried by email)
      v
split-bundle.js           Stage 2. Runs under Node on the NC Laptop. Splits the
                          bundle into a per-document Markdown tree with indexes
                          and a bidirectional link graph.
```

`extract-confluence.js` can also emit the finished tree directly
(`output: 'files'`) for zipping, when Node isn't available on the far side. That
path duplicates the split logic — **if you change one, change both.**

### The bundle format is the contract between the stages

```
<!--CONFLUENCE-BUNDLE {"base","root","rootTitle","generated","pages"}-->

<!--CONFLUENCE-PAGE {"id","title","space","url","version","updated",
                     "parent","depth","links","children","images"}-->
# Page Title

...markdown...
```

- `links` = in-text cross-references. `children` = sub-pages. **Kept separate on
  purpose** — they mean different things to a reader.
- In-text page references are emitted as `(confluence://<id>)` placeholders and
  resolved to relative `.md` paths in stage 2, or to absolute Confluence URLs
  when the target isn't in the bundle.
- `split-bundle.js` tolerates bundles missing `children`/`images` (older format).
  Keep it that way.

## Target environment: Confluence **Data Center**, not Cloud

`https://confluence-datacenter.du.ae`, no `/wiki` context path, space `NET`.
Cloud assumptions break here:

- Internal links render as `/display/SPACE/Page+Title` with **no page id**.
  They must be resolved via `/rest/api/content?spaceKey=X&title=Y`. Without this,
  roughly 9 of 42 links on a real page are found instead of 40. This is the
  single highest-value behaviour in the crawler — do not regress it.
- Page URLs come from the API's `_links.webui`. Do not construct URLs.
- Uses the **v1** REST API (`/rest/api/content/{id}`), which DC serves.

## Non-obvious behaviours, and why they exist

Each of these was added after measuring real output. Removing one re-introduces a
specific, verified problem.

| Behaviour | Why |
|---|---|
| `depth: 1` default | Depth 2 captured **no more** of the root's own references (40 of 42 either way) but doubled the bundle to ~320k tokens, 47% of it second-hop pages, and hit both caps so the crawl stopped mid-queue — incomplete *and* order-dependent. To go deeper, re-run with that page as root. |
| draw.io base64 decoding | These macros dump ~1,000 chars of base64 JSON into page text. Decoded just far enough to keep `diagramName`, so `[diagram: Discounts]` replaces ~270 tokens of noise. Measured: 3 blobs, ~801 tokens, on one page. |
| Jira placeholder stripping | Async Jira macros leave `KEY-123 - Getting issue details... STATUS` behind, 13 times on one real page. |
| `dropTableRows` | "History Log" nests a table inside a table cell, flattening to a ~4,000-char cell of escaped pipes. "Incoming links" duplicates the generated backlinks. |
| List indentation keeps nested lines untrimmed | Trimming continuation lines flattened 4 levels of conditional logic onto one indent, destroying which branch a step belonged to. |
| Loud warnings when a cap is hit | Hitting `maxPages`/`maxResolutions` means the crawl halted mid-queue: the result is arbitrary, not merely large. Silent truncation is the worst failure mode here. |
| Filenames from title, id only on collision | Readability for both humans and the model. `confluence_id` stays in front matter so nothing is lost. |
| `--doc` per-document subfolders | Without it, a second export overwrites the first document's `INDEX.md` and orphans its pages — silent data loss. |

## The retrieval design (the actual point)

Token efficiency comes from **lazy retrieval**, not from compressing page bodies.

```
confluence/INDEX.md              ~1 KB   library of design items
  <design-item>/INDEX.md         ~3-5k   pages, summaries, token costs
    pages/*.md                   150-400k combined — never bulk-loaded
```

Three cheap hops. A reader loads ~5k tokens to answer from a 400k-token corpus.
Every page ends with a `## Page relationships` block (Parent / Sub-pages /
References / **Referenced by**). Backlinks are the one edge a reader cannot derive
from the page itself; they answer "what depends on this".

**Do not** propose summarising or truncating page bodies to save tokens. The
bodies are the payload; the indexes are the savings.

## Files

| File | Role |
|---|---|
| `extract-confluence.js` | Stage 1, browser console. All config in the `CFG` block at the top. |
| `split-bundle.js` | Stage 2, Node. No dependencies. |
| `make-bookmarklet.js` | Packages stage 1 as a bookmarklet (bookmarks sync on Citrix; DevTools Snippets don't). Strips comments with a real tokenizer walk — a regex would corrupt `confluence://` inside strings. Appends `void 0` so the async IIFE's Promise doesn't trigger navigation. |
| `HOWTO.md` | Human walkthrough. Keep in sync with behaviour changes. |
| `README.md` | Design rationale and measurements. |

## Testing

There is no test runner. Verification has been done by exercising **shipped
code** against **real exports**, not fixtures alone:

- Slice the converter out of `extract-confluence.js` and run it against realistic
  DC markup in a real DOM (browser), asserting on the Markdown.
- Slice the emit block and run it under Node with stubbed `document`/`Blob`/`URL`
  to capture downloads instead of writing them.
- Run `split-bundle.js` over an actual 60-page export and inspect the graph.

If you change the converter, verify against a real exported `.txt` in
`~/Downloads` if one is present. Regex-only reasoning about this HTML is
unreliable — Confluence markup is messier than it looks.

## Known limits — state them, don't paper over them

- **Diagrams are not captured.** Most screenshots in these docs are followed by a
  numbered "Layout Description" table that serves as the legend, so semantics
  survive and only pixel layout is lost. True diagrams (state machines) are a
  real gap. Pages list them in `images_not_captured:`.
- **PDF text extraction of these docs fails** — CID-encoded subset fonts. Images
  can be recovered from a PDF with zlib; text cannot, without CMap parsing.
- Tables with merged cells flatten to a best-effort grid.
- Attachments are not downloaded.

## House style

Match the existing code: no dependencies, no build step, comments that explain
*why* rather than *what*, and config surfaced in one block at the top rather than
scattered. Report measured numbers, not estimates, when justifying a change.
