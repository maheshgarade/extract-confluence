# Configuring Cline to use the Confluence export

How to point [Cline](https://cline.bot) at a `confluence/` library produced by
this project, so it retrieves pages instead of you pasting them.

Verified against **Cline 4.1.x** (extension id `saoudrizwan.claude-dev`).
For Kilo Code, see [SETUP-KILOCODE.md](SETUP-KILOCODE.md) — it works differently.

Placeholders used below:

| Placeholder | Means |
|---|---|
| `<WORKSPACE>` | the folder that holds your repos and the `confluence/` folder |
| `<TOOLS>` | wherever you cloned/copied this project |

---

## 1. Decide where `confluence/` lives

**If you work in one repo**, put it at the repo root: `<repo>/confluence/`, and
add `confluence/` to `.gitignore` unless you want the docs committed.

**If you work across several repos** (the common case), put it *beside* them:

```
<WORKSPACE>/
  confluence/          <- one shared copy
  repo-a/
  repo-b/
```

This keeps it out of every repo's git status. Then make it visible to all of
them with a multi-root workspace — create or edit a `.code-workspace` file:

```json
{
  "folders": [
    { "path": "repo-a" },
    { "path": "repo-b" },
    { "path": "confluence" }
  ]
}
```

Open that `.code-workspace` file in VS Code. Cline sees every root, so
`confluence/` is reachable no matter which repo you're working in.

> If `<WORKSPACE>` is itself a git repo, add `confluence/` to its `.gitignore`.

## 2. Install the rule

The rule teaches Cline the index-first retrieval habit. Without it, Cline will
happily read 40 files and burn your context.

**Global — applies to every project (recommended):**

Copy `<TOOLS>/templates/confluence-design-docs.rule.md` to:

| OS | Path |
|---|---|
| Windows | `%USERPROFILE%\Documents\Cline\Rules\confluence-design-docs.md` |
| macOS / Linux | `~/Documents/Cline/Rules/confluence-design-docs.md` |

**Or per-project:**

Copy it to `<repo>/.clinerules/confluence-design-docs.md`.

> `.clinerules` can be either a single file **or** a directory of `.md` files.
> If your repo already uses a `.clinerules` *directory*, add your file inside it
> — don't replace the directory with a file.

Then verify: open Cline, click the **Rules** icon under the chat input. Your file
should be listed and toggled **on**.

## 3. Install the workflow (optional but recommended)

This gives you a `/design-docs` command that runs the whole retrieval sequence.

1. Copy `<TOOLS>/templates/design-docs.workflow.md` to:

   | OS | Path |
   |---|---|
   | Windows | `%USERPROFILE%\Documents\Cline\Workflows\design-docs.md` |
   | macOS / Linux | `~/Documents/Cline/Workflows/design-docs.md` |

   Per-project alternative: `<repo>/.clinerules/workflows/design-docs.md`

2. **Open it and replace every `<CONFLUENCE_PATH>`** with the absolute path to
   your `confluence/` folder.

   This matters: in a multi-root workspace, a relative path usually resolves
   against the *first* root, which is rarely the confluence folder. Absolute
   paths always work.

The filename becomes the command name — `design-docs.md` gives you `/design-docs`.

## 4. Turn on auto-approve for reads

Cline chat → **Auto-approve** dropdown → enable **Read files and directories**.

Without this you approve every single page read by hand, which makes index-first
browsing miserable. Leave write and execute **off** — this workflow only reads.

## 5. Check your model's context window

Cline needs to know your model's real context size, especially with a proxy like
LiteLLM or OpenRouter where it can't always detect it.

Settings → your provider → confirm the context window is right. If it's set too
low, Cline truncates or errors partway through a page; too high and it overflows
without warning.

---

## Using it

```
/design-docs why is the discount tab empty for prepaid plans?
```

Or manually:

```
@confluence/INDEX.md

Why is the discount tab empty for prepaid plans?
```

### The one rule

**Never `@`-mention the whole `confluence/` folder or a whole `pages/` folder.**
One design item is 150k–400k tokens. The index files exist precisely so Cline
opens two or three pages instead.

### What a correct run looks like

1. Reads `confluence/INDEX.md` (~1 KB)
2. Names the design item it picked, and why
3. Reads that item's `INDEX.md` (~3–5k tokens)
4. Opens 2–3 pages
5. Answers, quoting the rule and citing the Confluence URL

Total: roughly 10–20k tokens against a 400k-token corpus.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Cline reads dozens of files | Rule not loaded | Rules icon → confirm the file is listed and on |
| Cline can't find `confluence/INDEX.md` | Not a workspace root | Add it to `.code-workspace`, reopen the workspace file |
| `/design-docs` doesn't appear | Wrong folder, or bad filename | Must be in `Documents/Cline/Workflows/` (global) or `.clinerules/workflows/` (project), ending `.md` |
| Workflow runs but can't read the index | `<CONFLUENCE_PATH>` not replaced | Edit the workflow, use the absolute path |
| Approval prompt on every file | Auto-approve off | Auto-approve → Read files and directories |
| Answers ignore the docs | Rule present but not applied | Say "use the confluence docs" once; if it still ignores them, the rule file is likely in the wrong place |
| Context overflows mid-task | Context window misconfigured, or a huge page was opened | Check provider settings; check the page's `~N tok` in the index first |
