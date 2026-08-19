---
description: Answer a question from the Confluence design docs (library index first, no bulk loads)
---
# Design docs lookup

Answers a design question from the exported Confluence library.

Usage: `/design-docs why is the discount tab empty for prepaid plans?`

> **Before using this file, replace `<CONFLUENCE_PATH>` below** with the absolute
> path to your `confluence/` folder, e.g.
> `C:/Users/you/dev/workspace/confluence` or `/Users/you/dev/workspace/confluence`.
>
> Absolute paths are used deliberately. In a multi-root workspace a relative path
> usually resolves against the *first* root, which is rarely the confluence
> folder.

## Step 1: Load the library index

<read_file>
<path><CONFLUENCE_PATH>/INDEX.md</path>
</read_file>

Pick the ONE design item that matches the question and say why in a line. If
none fits, say so and stop — do not guess, and do not open a design item "just
to check".

## Step 2: Load that design item's index

Read `<CONFLUENCE_PATH>/<design-item-folder>/INDEX.md`.

From its summaries, name **at most 3** pages that bear on the question, with a
one-line reason each. Check the `~N tok` figure before committing to a large
page — single pages can run to 45k tokens.

## Step 3: Read only those pages

Read them one at a time from that design item's `pages/` folder.

After each page, check its `## Page relationships` block:
- follow a **Reference** when the page defers detail ("for details, please refer to ...")
- consult **Referenced by** when the question is about changing behaviour, to see
  what else depends on this page

Stop as soon as you can answer. Report how many pages you opened.

## Step 4: Answer

- Quote the specific rule or step the answer rests on.
- Cite the page's `url` from its front matter so the user can open the real page.
- If the answer depends on an `[image: ...]` or `[diagram: ...]` with no numbered
  "Layout Description" table beside it, say the content is missing and name the
  image — do not infer what it shows.
- If the design doc and the code disagree, report the discrepancy rather than
  assuming either is right.
- Note the page's `updated` date if the answer hinges on recent behaviour.
