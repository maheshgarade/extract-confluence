# Page Export for Confluence and Jira

Export a Confluence page or a Jira issue, plus the pages and issues it links
to, as **one zip file** that an AI assistant or a person can work from without
access to Confluence or Jira.

You run it in your own browser, where you are already logged in. It reads
through the site's own REST API with your session, the same way the
Confluence or Jira web page does, and saves the result to your Downloads
folder. It needs no API token, no connector or MCP server, and no admin
rights, and sends nothing to any server.

Works with Confluence Cloud and Data Center / Server, Jira Cloud and
Data Center / Server, and Jira Service Management portal requests.

> Not affiliated with or endorsed by Atlassian. Confluence and Jira are trademarks of Atlassian.

## What people use it for

A Confluence page or a Jira epic is usually the source of truth for
*something*: a feature design, a requirement, an API contract, a bug report, a
runbook, a decision. The export gives it to whoever needs it, with its
structure intact:

- **Development tasks.** Give an AI coding assistant the design and the
  tickets behind a feature: field rules, tables, screenshots, acceptance
  criteria, and the comments that settled open questions.
- **Bug fixing.** Take the bug report with its attachments and linked issues,
  plus the design page that says what should happen.
- **Test design.** Generate test cases or scenarios from requirements and
  epics. Tables, mockups and comments survive, unlike in a PDF print.
- **Reviews and summaries.** Summarize, compare or translate specs and tickets,
  or check two versions against each other.
- **Sharing across an access boundary.** Someone with access exports; someone
  without access (a vendor, a team on another network, an AI tool that cannot
  log in) works from the zip. Follow your organization's rules for sharing
  content.
- **Offline snapshots.** Keep a copy as it was on a given date, and diff it
  later.

Why not print to PDF? A printed page loses its text layer on some setups, breaks
tables across pages, flattens links, drops comments and attachments, and leaves
the reader (human or OCR) to reconstruct all of that.

## What is in the zip

The file is named after what you exported, with the local date and time, so
repeated exports never overwrite each other:

```
Customer-Onboarding_123456_2026-12-16_1432.zip     (Confluence: title_page-id_date_time)
ABC-123_Login-fails-on-SSO_2026-12-16_1432.zip      (Jira: key_summary_date_time)
```

Everything sits in one folder with the same name:

```
<name>/
├── README.md                  how to read the export
├── INDEX.md                   start here: every item with a one-line summary, and what was left out
├── manifest.json              machine-readable: items, files, checksums, settings, what was not exported and why
├── pages/                     Confluence
│   ├── <id>-<title>.md            readable copy: headings, tables, lists, links, images, comments
│   ├── <id>-<title>.storage.html  the page source exactly as Confluence stores it (authoritative)
│   ├── <id>-<title>.view.html     the page as Confluence renders it (included pages filled in)
│   └── <id>-<title>.comments.json page and inline comments, with replies
├── issues/                    Jira
│   ├── <KEY>-<summary>.md         readable copy: details table, description, rich-text fields
│   │                              (e.g. acceptance criteria), child issues, linked issues,
│   │                              web links, attachments, comments, optional history
│   ├── <KEY>.json                 the full REST answer: every field, field names (authoritative)
│   └── <KEY>.comments.json        comments with author, date, visibility
└── attachments/
    └── <page id or issue key>/<file>   images and files (Jira: every file on the issue)
```

Links between exported items are relative (`../issues/ABC-124-….md`); links to
anything else keep their web address. Images and files point into
`attachments/`, at the place where they appear in the text.

**Everything is tied to its place in the text:**

- **Headings** get GitHub-style anchors (`#field-rules`; a repeated heading becomes
  `#details-1`). The manifest lists them per item as `outline`.
- **Images, diagrams and files** stay inline. The manifest lists each one in
  `references`, with its `section` (heading path), `anchor`, nearby `context`
  text and `position`. A tool can therefore tie a screenshot to the step or
  field rule next to it.
- **Inline comments** get a footnote mark right after the commented text
  (`Main flow[^c1]`), with the whole thread as the footnote under
  "Inline comments". In `comments.json` each one has `markerRef` (Confluence's
  marker id), `footnote` and `anchoredAt` (file, section, anchor, context).
  Page comments stay in a normal "Comments" list.

### `manifest.json`

| Field | Meaning |
|---|---|
| `format`, `formatVersion` | `page-export`, `1` |
| `extractor` | tool and version |
| `source`, `root`, `exportedAt`, `name` | which site, which page or issue, when, file name |
| `sites`, `sitesNotAllowed` | every site read in this export (with how many pages and issues came from each), and connected sites that were not allowed yet |
| `settings` | the settings used, so the export can be repeated |
| `counts` | pages, issues, files, files not included, comments, unfollowed links, failures, requests, seconds |
| `complete`, `warnings` | `false` with the reason when a limit was hit or the export was cancelled |
| `pages[]` | per Confluence page: id, `site`, title, space, url, version, updated, breadcrumbs, depth, `via`, labels, files with SHA-256, links, children, included pages, Jira keys, external links, images, linked files, diagrams, all attachments, comment count, `outline`, `references`, `inlineComments` |
| `issues[]` | per Jira issue: key, `site`, title, type, status, priority, project, dates, people, labels, components, versions, depth, `via`, parent, children, linked issues (with relation), web links, issue keys found in custom fields, attachments, comment count, `outline`, `references` |
| `unfollowed[]` | every linked page or issue that is **not** in the zip, with a `reason` |
| `crossSiteLinks[]` | links to Confluence or Jira on sites that are **not connected** (see *Connected sites*) |

`via` says how an item was reached: `root`, `link`, `child`, `include`,
`parent`, `mention`, `cross-site` (from another site), `jira-macro` (a Jira
issue macro on a Confluence page) or `field-key` (an issue key in a custom field).
Items reached from another site also have `fromSite`.

`unfollowed[].reason`:

| Reason | Meaning |
|---|---|
| `depth` | beyond the link depth setting |
| `other-space`, `other-project` | outside the allowed spaces or projects |
| `no-access` | your account cannot open it |
| `not-found` | deleted or moved |
| `too-large` | linked page bigger than the size limit |
| `excluded-title` | title matched a skip pattern |
| `page-cap` | the item limit was reached first |
| `cancelled` | you pressed Cancel |
| `title-not-found`, `title-lookup-cap` | a title-only link that could not be resolved |
| `children-off`, `links-off` | that kind of link is switched off |
| `site-access-not-granted` | on a connected site that you have not allowed yet |
| `login-needed` | on a connected site where you are not logged in in this browser |
| `network`, `error` | the request failed after retries (`detail` has the message) |

## Linked pages and issues: how deep it goes

- **Depth 0:** only the page or issue you are on.
- **Depth 1** (default): adds what it links to, and its children.
  - Confluence children are child pages.
  - Jira children are sub-tasks, and an epic's issues (`"Epic Link" = KEY`, or
    `parent = KEY` on newer sites).
  - Jira links are issue links, the parent, and issues linked in the text.
- **Depth 2 and 3:** add the links of those, and so on. For an epic, depth 2
  reaches the sub-tasks of its stories.
- **Included Confluence pages** ("include page" / "excerpt include") are always
  exported, whatever the depth: they are part of the page.

Why the default is 1: on a well-linked design page, depth 2 was measured at
roughly twice the size, with almost half of it on unrelated pages. It also hit
the item limit, which makes the result depend on crawl order. If one linked
item matters, export it on its own; `INDEX.md` lists which items were left out.

## Connected sites

Design work usually spans two sites: the Jira epic on one, the design pages on a
Confluence site, sometimes a second Jira for builds. By default, the export reads
only the site it starts on, and links to other sites are listed under
`crossSiteLinks`.

Add those sites under **Connected sites** in the settings, and their links are
followed too, in the same zip:

1. Open the extension's settings (popup → *All settings and connected sites…*).
2. Click **Add site**, choose Confluence or Jira, and enter the site address. A
   page link also works; it is shortened to the site.
3. Click **Allow access**. Chrome asks once per site.
4. Stay logged in to that site in the same browser.

How it works:
- The extension's background script fetches pages from connected sites with your
  normal browser login on that site. It only reads (GET), and only from sites you
  allowed.
- No tokens, passwords or API keys are needed or stored.
- A link to another site counts as one hop, like any link.
- Pages and files from a connected site get the site name in their file name, for
  example `pages/wiki.example.com_555-onboarding-design.md`.
- Links between items in the export point at the local copies, across sites too.
- **Jira issue macros** on Confluence pages are followed on the connected Jira.
- **Issue keys in Jira custom fields** (for example a build epic on another Jira)
  are followed only when *Follow issue keys found in custom fields* is on. Each
  connected Jira is tried in turn.
- **Atlassian Cloud:** Jira and Confluence at the same `*.atlassian.net` address
  are connected automatically.
- If you are not logged in to a connected site, its items are listed as
  `login-needed`. If you have not allowed it yet, they are listed as
  `site-access-not-granted`. The rest of the export continues either way.

### Settings file

**Export settings…** and **Import settings…** on the settings page save and load
one JSON file. Use it to give a whole team the same setup: the same connected
sites, depth and limits, so that every export looks the same.

```json
{
  "format": "page-export-settings",
  "version": 1,
  "sites": [
    { "type": "confluence", "url": "https://wiki.example.com" },
    { "type": "jira", "url": "https://jira.example.com" }
  ],
  "settings": {
    "depth": 1,
    "attachments": "referenced",
    "includeComments": true,
    "followFieldKeys": true,
    "extraSpaces": ["ARCH"],
    "maxPages": 80
  }
}
```

- Settings can also be written at the top level, without `"settings"`.
- Missing settings keep their current value. Unknown settings are ignored and
  reported.
- Anything that looks like a token, password or key is ignored, with a warning.
  The file never needs one.
- After an import, click **Allow access** for the listed sites.

## Install and use

### Browser extension (Chrome, Edge)

1. Install **Page Export for Confluence and Jira** from the Chrome Web Store, or
   load it unpacked (see *Build*).
2. Open the Confluence page or Jira issue.
3. Click the extension icon (or press **Alt+Shift+E**), check the settings, and
   click **Export**.
4. Progress is shown in the popup and in a small box at the bottom of the page.
   You can close the popup. **Cancel** stops the export and still saves what
   was collected so far.
5. The zip appears in your Downloads folder.

Settings are remembered and synced with your browser profile. The popup has the
quick settings; everything else, including connected sites and the settings file,
is on the settings page.

### Without installing anything (browser console)

Use this where extensions are blocked.

1. Open the page or issue, press `F12`, and open **Console**.
2. Paste the whole of [`page-export.js`](page-export.js) and press Enter. Some
   browsers first ask you to type `allow pasting`.

To change settings, run this before pasting:
`window.__CONFLUENCE_EXPORT_CFG__ = { depth: 2 }`. You can also edit the `CFG`
block at the top of the file. The file is too large for a bookmarklet.

## Settings

| Setting (popup / `CFG`) | Default | What it does |
|---|---|---|
| Link depth / `depth` | `1` | Link hops to follow (0–3) |
| Files / `attachments` | images and linked files | `referenced`: Confluence images, linked files and diagram previews, plus every file on a Jira issue. `all`: also every other Confluence page attachment. `none`: no files; they are still listed |
| Comments / `includeComments` | on | Page, inline and issue comments, with replies |
| Children / `followChildren` | on | Child pages; sub-tasks and epic issues |
| Linked items / `followLinks` | on | Pages linked from the text; issue links, parent, issues in the text |
| Format / `output` | zip | `zip`, or `bundle` (one Markdown text file, no files or source) |
| Fetch included pages / `followIncludes` | on | Confluence include macros |
| Stay in this space / `sameSpaceOnly` | on | Skip linked Confluence pages in other spaces |
| Also allow spaces / `extraSpaces` | — | Space keys allowed anyway |
| Stay in this project / `sameProjectOnly` | off | Skip linked Jira issues in other projects |
| Also allow projects / `extraProjects` | — | Project keys allowed anyway |
| Change history / `includeHistory` | off | Jira field changes over time |
| Max pages + issues / `maxPages` | `80` | Hard stop for one export |
| Skip linked pages over / `maxPageTokens` | `25000` | Size limit for linked pages (≈ 4 characters per token); 0 = none. Never applies to the start page |
| Skip a file over / `maxFileBytes` | 25 MB | Per-file limit (files from connected sites: 40 MB at most) |
| Stop files after / `maxTotalBytes` | 500 MB | Total limit for files |
| Skip titles / `excludeTitles` | `\[Deprecated\]` | Regular expressions matched against page titles and issue summaries |
| Leave out table rows / `dropTableRows` | history log, incoming links | Rows left out of the Markdown (the source files keep them) |
| Follow issue keys in custom fields / `followFieldKeys` | off | Jira: follow keys found in custom fields, on connected Jira sites |
| Connected sites / `connectedSites` | — | Other Confluence and Jira sites whose links are followed (see above). Console use: same-address sites only |
| Pause between requests / `delayMs` | `100` | Keeps the load on the server low |
| `timeoutMs`, `retries` (console only) | 30 s, 4 | Per-request timeout; retries on rate limits, server errors and network errors |

## How it handles problems

| Situation | What happens |
|---|---|
| Not a Confluence page or Jira issue (dashboard, search, board, browser page) | The popup says so and Export stays disabled |
| Session expired, or a login / single sign-on page comes back instead of data | Stops with "your session has expired: reload, log in, try again" |
| Rate limited (HTTP 429) or server busy (5xx) | Waits (honouring `Retry-After`), then retries with backoff |
| Network error or timeout | Retries with backoff, then records the item as `network` |
| A linked page or issue you cannot open | Skipped, listed as `no-access`; the export continues |
| No agent access to a service desk request | Exported through the customer portal API instead |
| Jira Cloud retired the old search API | Uses the newer search API automatically |
| Connected site: not logged in | One try, then its items are listed as `login-needed`; the export continues |
| Connected site: not allowed yet | Nothing is requested from it; its items are listed as `site-access-not-granted` |
| Issue key in a field not found on the first connected Jira | The next connected Jira is tried |
| Settings file broken, wrong format or with tokens | Not imported (or the tokens are dropped), with the reason shown |
| Confluence Cloud REST v1 unavailable | Falls back to REST v2; if that fails too, exports the page as shown in the tab |
| File too large, or the total file limit reached | File skipped and listed with the reason |
| Same file name twice | Saved as `name-2.ext` |
| Unsafe file names (Windows reserved names, `:`, `?`, very long names) | Cleaned up |
| Invalid setting (bad pattern, wrong key, bad site address, number out of range) | Shown in the popup and settings page; numbers are clamped |
| Page open in the editor | Warns that the last published version is exported |
| Export already running in the tab | Shows its progress and offers Cancel |
| Cancel | Finishes the item in progress, saves a zip marked incomplete |
| Anything unexpected | Stops with the error message; the console has the details |

## Limits

- Other Confluence or Jira sites are read only when they are connected, allowed,
  and you are logged in to them in the same browser.
- Images hosted on other websites are not downloaded; their address is kept.
- Diagrams without a PNG preview, and live Jira tables inside Confluence, are
  kept as names or issue keys. The page source still has the macro.
- Only the current version of a page is exported. Jira change history is
  optional.
- Tables with merged cells become a simple grid in the Markdown. The source
  files keep the original.

## Privacy

The extension reads the tab you click it on, when you click it, and the
connected sites you allowed, while an export runs. It uses your existing browser
login and saves the result to your own Downloads folder. It has no servers and no
analytics, and it makes no network requests other than to those sites. See [PRIVACY.md](PRIVACY.md), also published at https://gist.github.com/maheshgarade/2d07714e92a787fced11e8c6ac7f5b6d.

## Build and publish

```
node build-extension.js
```

The build:
1. copies `page-export.js` into `extension/`, so the extension and the console
   route run the same code;
2. draws the icons;
3. checks the manifest;
4. writes `dist/page-export-<version>.zip`.

- **Try it:** in `chrome://extensions`, turn on Developer mode, click
  **Load unpacked**, and pick the `extension/` folder. After changing the code,
  run the build again and click the reload icon on the extension card.
- **Publish:** upload the zip from `dist/` in the Chrome Web Store developer
  dashboard. The listing text and the permission explanations are in
  [STORE-LISTING.md](STORE-LISTING.md).

You need Node 18 or later to build. The extension itself has no dependencies.

## Other output: a Markdown library

`output: 'bundle'` writes one plain-text file, which is useful when mail filters
block zips. [`split-bundle.js`](split-bundle.js) turns it into a Markdown folder
with an `INDEX.md` and a "Referenced by" section on each page:

```
node split-bundle.js "<path to the .txt file>"
```

## Files

| File | Purpose |
|---|---|
| [`page-export.js`](page-export.js) | The exporter. Runs in the browser (extension or console) |
| [`extension/`](extension/) | Browser extension: popup, settings, manifest, icons |
| [`build-extension.js`](build-extension.js) | Builds and packs the extension |
| [`split-bundle.js`](split-bundle.js) | Turns a text bundle into a Markdown folder |
| [`PRIVACY.md`](PRIVACY.md), [`STORE-LISTING.md`](STORE-LISTING.md) | Privacy policy and Web Store listing text |
