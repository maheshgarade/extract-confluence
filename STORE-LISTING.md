# Chrome Web Store listing — Page Export for Confluence and Jira

Text to paste into the Chrome Web Store developer dashboard.

## Name

Page Export for Confluence and Jira

## Summary (max 132 characters)

Export a Confluence page or Jira issue, with linked items, as one AI-ready zip: Markdown, source, files, comments.

## Category

Workflow & Planning (alternative: Developer Tools)

## Description

Turn a Confluence page or a Jira issue into one zip file that an AI assistant,
or a person without access, can work from.

Open a page or an issue, click Export, and get:
• Readable Markdown with real tables, lists, links and images
• The original source: Confluence storage format, Jira REST data with every field
• Images and files: page images, linked files, diagram previews, Jira attachments
• Comments with replies, including inline comments and the text they refer to
• For Jira: details, description, acceptance criteria and other rich-text fields,
  sub-tasks, an epic's issues, linked issues, web links, optional history
• INDEX.md to start reading, and a manifest listing every item and file, plus
  every linked page or issue that was NOT exported, with the reason

Linked items are followed to the depth you choose (default: the item plus what
it links to). Pages pulled in by "include page" macros are always exported.
Connect your other Confluence and Jira sites, and a Jira epic comes out together
with its design pages from Confluence, in one zip, using your normal login on
each site. The
file is named after the page or issue, with date and time, so repeated exports
never overwrite each other.

Use it to:
• give an AI coding assistant the design and tickets behind a feature or a bug
• generate test cases from requirements and epics
• summarize, review, compare or translate specifications
• share a page or epic with a team or tool that cannot log in
• keep an offline snapshot

How it works:
• Runs in your browser with your existing login: no API token, no connector, no
  admin setup.
• Works with Confluence and Jira Cloud and Data Center / Server, and Jira
  Service Management portal requests.
• Handles rate limits, expired sessions, missing permissions and large pages,
  and tells you what was left out.
• Nothing leaves your computer: no servers, no analytics, no tracking. The file
  goes to your Downloads folder.
• Settings: link depth, children, linked items, included pages, files, comments,
  history, spaces and projects, connected sites, size and item limits, title
  patterns to skip, request pace. Share one setup with your team as a settings
  file. Shortcut: Alt+Shift+E.

Not affiliated with or endorsed by Atlassian. Confluence and Jira are trademarks
of Atlassian.

## Single purpose (privacy tab)

Export the Confluence page or Jira issue in the current tab, and the items linked
from it, to a zip file on the user's computer.

## Permission justifications (privacy tab)

- **activeTab:** to read the page or issue in the current tab, only after the
  user clicks the extension, and only that tab.
- **scripting:** to run the exporter in that tab, so it can call the site's own
  REST API with the user's existing session and save the file.
- **storage:** to remember the user's export settings and connected sites.
- **Optional host permissions (requested per site, at runtime):** only for the
  Confluence or Jira sites the user adds under "Connected sites" and allows in
  Chrome's prompt. The background script uses them to read (GET) pages and files
  linked from the exported item, because a page cannot read another site itself.
  Nothing is granted at install, and no site is read unless the user added and
  allowed it.

No host permissions are granted at install. The start page is read through
activeTab, after the user clicks the extension.

## Remote code

No. All code is in the package. The extension does not load or run code from
any server.

## Data usage disclosures

- Data sent to the developer: **none.** The extension reads website content
  (the pages and issues the user chooses to export) only to write the export
  file on the user's computer.
- Not sold, not used for anything other than the single purpose, not used for
  creditworthiness or lending.

Privacy policy URL: https://gist.github.com/maheshgarade/2d07714e92a787fced11e8c6ac7f5b6d
(the public copy of [PRIVACY.md](PRIVACY.md); update the Gist whenever PRIVACY.md changes).

## Assets to prepare

- Icon 128×128: `extension/icons/icon128.png` (already in the package)
- At least one screenshot, 1280×800 or 640×400: the popup on a Confluence page,
  the popup on a Jira issue, the unzipped export in a file explorer. **Use test
  or public content only: no company data.**
- Optional small promo tile 440×280.

## Before submitting

1. `node build-extension.js`
2. Load `extension/` unpacked and export real pages: a Confluence page with
   images and comments, a Jira epic, a Jira issue with attachments. Cloud and
   Data Center if possible.
3. Upload `dist/page-export-<version>.zip`.
4. Increase `version` in `extension/manifest.json` for every new upload.
