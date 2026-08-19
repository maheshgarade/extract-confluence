# How to get a Confluence design doc into Cline

A plain walkthrough, start to finish. About 5 minutes once you've done it once.

**The situation:** Confluence only opens on the Sandbox (Citrix). Your code and
Cline are on the NC Laptop. The two can only talk by email. So we export the
design page as a text file on the Sandbox, email it to ourselves, and unpack it
on the NC Laptop.

```
   SANDBOX (Citrix)              EMAIL              NC LAPTOP
   Confluence + Edge          (you send it)      Cline + your repos
   -----------------                             ------------------
   run the script      -->   one .txt file  -->  run one command
   -> .txt in Downloads      (like a PDF)        -> confluence/ folder
```

---

# PART 1 - On the Sandbox: get the export

## First time only: save the script as a Snippet

Doing this once means you never have to paste the script again.

1. Open any Confluence page in Edge.
2. Press **F12** to open Developer Tools.
3. Go to the **Sources** tab, then **Snippets** in the left panel.
   If you can't see Snippets, click the `>>` arrows to find it.
4. Click **+ New snippet** and name it `confluence`.
5. Paste the contents of `extract-confluence.js` into the editor on the right.
6. Press **Ctrl+S** to save.

> **Getting the script onto the Sandbox:** copy it from the NC Laptop through the
> Citrix clipboard, or email `extract-confluence.js` to yourself as a `.txt`.
> Open it with **Notepad** - never double-click a `.js` file on Windows, because
> Windows will try to run it instead of opening it.

> **If Citrix wipes your profile at logout**, the snippet disappears and you will
> redo this each session. Check at your next login: if the snippet is still
> there, you're set for good.

## Every time: run it

1. Open the design page you want, in Edge.
   The address should look like `.../display/NET/Blue+-DI-CPQ-...`
2. Press **F12**, then **Sources**, then **Snippets**, then click `confluence`.
3. Press **Ctrl+Enter** to run it.
4. Switch to the **Console** tab to watch it work.

You should see something like this:

```
[confluence] root page 479047584 | depth 1 | max 80 pages
[confluence] [1/80] d0 Blue -DI-CPQ-CS-001-05 Apply a Discount (46,852 chars, +33 title links)
[confluence] [2/80] d1 Blue -DI-CPQ-CS-AP-001 Apply a Card Discount (9,351 chars)
...
[confluence] done: 41 pages, 680,000 chars, ~170,000 tokens
[confluence] saved: confluence-blue-di-cpq-cs-001-05-apply-a-discount-2026-08-19.txt
```

The `.txt` file is now in the Sandbox's **Downloads** folder.

It should **not** say `STOPPED AT THE 80-PAGE CAP`. If it does, see
Troubleshooting at the bottom.

### If you don't have the snippet saved

Paste the script into the **Console** tab instead and press Enter. The first
time, Edge refuses and shows a warning. Click into the console, **type**
`allow pasting` - you have to type it, pasting it doesn't work - press Enter,
then paste the script.

---

# PART 2 - Email it to yourself

Exactly like you used to email the PDF. Attach the `.txt` from the Sandbox's
Downloads folder and send it to your own address.

One email per design document. The file is around 1 MB, much smaller than the
PDFs were.

---

# PART 3 - On the NC Laptop: unpack it

1. Save the attachment into your **Downloads** folder.
2. Open a terminal - Git Bash, PowerShell, or the VS Code terminal.
3. Run this, with the real filename in the middle:

```bash
node "C:/Users/maga0721/Desktop/Projects/Learn AI/Extract Confluence/split-bundle.js" "C:/Users/maga0721/Downloads/PASTE-THE-FILENAME-HERE.txt" -o "C:/Users/maga0721/Desktop/local/SD.DU.BSS/confluence" --doc --clean
```

**Always include `--doc`.** It gives each design document its own folder and
updates the master list. Without it, a new export overwrites the previous one's
index and you lose track of the older pages.

You should see:

```
wrote 41 pages to C:\...\SD.DU.BSS\confluence\blue-di-cpq-cs-001-05-apply-a-discount
  INDEX.md          ~2,900 tokens
  pages/ (total)    ~168,000 tokens

library index rebuilt: 3 design item(s) in C:\...\SD.DU.BSS\confluence
```

That's it. The document is now available to Cline from every repo.

## What you end up with

```
SD.DU.BSS/
  confluence/
    INDEX.md                                    <- master list of all documents
    blue-di-cpq-cs-001-05-apply-a-discount/
      INDEX.md                                  <- list of pages in this document
      pages/                                    <- the actual pages
    blue-di-csrd-ft-rca-to-rca-020-transfer-msisdn-fast-track/
      INDEX.md
      pages/
  Cloud.CSRD/
  du-cpq-widgets/
  TOMS/   ...
```

You never edit these files by hand. To update a document, re-run Parts 1 to 3 -
it replaces that document's folder and leaves the others alone.

---

# PART 4 - Using it in Cline

Open any of the `.code-workspace` files. You'll see a **confluence** folder in
the Explorer alongside your repos.

## The easy way

In the Cline chat box, type:

```
/design-docs why is the Discounts tab empty for Home HFHW plans?
```

That runs a saved workflow: it reads the master list, picks the right document,
opens only the pages it needs, and answers with a link to the real Confluence
page.

## The manual way

```
@confluence/INDEX.md

Why is the Discounts tab empty for Home HFHW plans?
```

Cline reads the master list, then drills down on its own.

## The one rule

**Never drag in the whole `confluence` folder, or a whole `pages` folder.**

One design document is 150,000 to 400,000 tokens. Loading all of it will blow up
the context and cost a fortune. The entire point of the index files is that Cline
opens two or three pages instead.

## What a good answer looks like

Cline should:

- read the master `INDEX.md` first
- tell you which document it picked, and why
- open a handful of pages, and say how many
- quote the actual rule, and give you the Confluence URL
- tell you if a diagram was needed but wasn't captured

If Cline starts reading dozens of files, something is wrong - see Troubleshooting.

---

# Troubleshooting

| What you see | What it means | What to do |
|---|---|---|
| Console: `STOPPED AT THE 80-PAGE CAP` | The page links out too widely, so the export is incomplete and unpredictable | Open the script's `CFG` block and make sure `depth: 1`. Do not raise `maxPages`. |
| Console: `hit the 400 title-lookup cap` | Same cause | Same fix: `depth: 1` |
| Console: red `skip <id>: HTTP 403` | You don't have permission on that page | Normal. It's skipped, the rest carries on. |
| Console: everything returns `401` | Your Confluence session expired | Reload the Confluence tab and run it again |
| Edge won't let you paste into the Console | Self-XSS protection | Type `allow pasting`, press Enter, then paste |
| Snippet vanished after logging into Citrix | Non-persistent profile wiped the browser profile | Re-create the snippet, Part 1 |
| `node: command not found` | The terminal can't see Node | Use the VS Code terminal, or close and reopen your terminal |
| `error: no such file` | Filename or path typo | Copy the exact filename from Downloads, and keep the quotes |
| Cline reads dozens of files | The rules aren't loading | Cline, **Rules** icon, check `confluence-design-docs.md` is listed and switched on |
| Cline asks you to approve every file read | Auto-approve is off | Cline, **Auto-approve**, tick **Read files and directories** |
| A page shows `[image: something.png]` | Diagrams are not captured, by design | If it matters, screenshot that one page on the Sandbox and send it separately |

---

# Quick reference

**On the Sandbox:** F12, Sources, Snippets, `confluence`, Ctrl+Enter

**Email:** attach the `.txt` from Downloads

**On the NC Laptop:**

```bash
node "C:/Users/maga0721/Desktop/Projects/Learn AI/Extract Confluence/split-bundle.js" "C:/Users/maga0721/Downloads/<file>.txt" -o "C:/Users/maga0721/Desktop/local/SD.DU.BSS/confluence" --doc --clean
```

**In Cline:** `/design-docs <your question>`

---

# Good habits

- **One design document per export.** If a document references another one that
  you need in depth, open *that* page in Confluence and export it separately.
  Don't raise `depth` to try to capture everything at once - it gets big and
  incomplete at the same time.
- **Re-export when a design changes.** The front matter records the version and
  date, so Cline can tell you when a page looks stale.
- **Check the `updated` date** if an answer surprises you. The export is a
  snapshot, not a live view.
- **Diagrams are the known gap.** Most screenshots in these docs come with a
  numbered "Layout Description" table that acts as the legend, so little is lost.
  True diagrams, like state machines, are genuinely missing - send a screenshot
  when one matters.
