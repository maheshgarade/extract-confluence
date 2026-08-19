# Confluence design docs

Design documentation exported from Confluence lives in the `confluence/` folder.
It is a **library of design items**, each in its own subfolder:

```
confluence/
  INDEX.md                        <- library index, tiny, read this first
  <design-item-a>/
    INDEX.md                      <- that design item's page index
    pages/*.md
  <design-item-b>/
    INDEX.md
    pages/*.md
```

## How to read it

1. **Read `confluence/INDEX.md` first.** It is a short list of design items with
   one-line summaries. Pick the ONE that matches the question.

2. **Then read that design item's `INDEX.md`.** It lists every page in that item
   with a summary and an approximate token cost, nested by page hierarchy.

3. **Then open only the pages you need.** Do not read every file in a `pages/`
   folder — a single design item can run to 300k+ tokens. The index shows each
   page's token cost; check it before opening something large.

4. **Never load two design items at once.** If a question genuinely spans two,
   say so and handle them one at a time.

5. **Follow links yourself.** Pages link to each other with relative paths like
   `[Some Page](./some-page.md)`. When a page defers detail ("for details, please
   refer to ..."), read that file directly. Never ask the user to export it.

6. **Use the `## Page relationships` block** at the end of each page:
   - **Parent** / **Sub-pages** — the page tree. Sub-pages are part of the same
     design item, so they are usually in scope when the parent is.
   - **References** — other design items this page points at.
   - **Referenced by** — pages that point *here*. Use this to judge blast radius:
     if you are changing behaviour described on a page, everything listed here
     may depend on it. This edge exists nowhere else; you cannot infer it by
     reading the page itself.

7. **Links with a full `https://` Confluence URL** point outside the export. Do
   not try to read those as files. If one looks essential, name the page and ask
   the user to re-run the export with that page as the root.

## What is and isn't there

- Front matter carries `confluence_id`, `space`, `url`, `version` and `updated`.
  Cite the `url` when referring to a design decision so the user can open the
  real page.

- **Visual content is not captured.** Diagrams and screenshots appear as
  `[image: <name>]` or `[diagram: <name>]`, and pages that have any list them in
  an `images_not_captured:` front-matter field. Treat these as known gaps.
  - Many screenshots in design docs are immediately followed by a numbered
    "Layout Description" table. That table is the screenshot's legend — row 8
    describes the element labelled 8 in the picture. When one is present you
    have the semantics and only the pixel layout is missing; proceed normally.
  - When a marker has **no** accompanying table — a state machine or flow
    diagram, for example — the content really is missing. Say so explicitly and
    name the image so the user can send that one screenshot. Never infer what a
    diagram shows from its filename.

- The export is a point-in-time snapshot. Check `updated` in the front matter;
  if it looks stale relative to the code, flag it rather than assuming the doc
  is authoritative.

- Design docs describe intended behaviour. When the code disagrees with the doc,
  report the discrepancy — do not silently assume either one is correct.
