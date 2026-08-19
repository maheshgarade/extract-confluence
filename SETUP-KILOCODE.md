# Configuring Kilo Code to use the Confluence export

How to point [Kilo Code](https://kilocode.ai) at a `confluence/` library produced
by this project.

Verified against **Kilo Code 7.4.x** (extension id `kilocode.kilo-code`).
For Cline, see [SETUP-CLINE.md](SETUP-CLINE.md).

> **Read this first.** Kilo Code 7.4.x is a ground-up rewrite, and its rules
> system works differently from both older Kilo Code and Cline:
>
> - **Rules are explicit, not auto-discovered.** Older versions scanned for
>   `.kilocode/rules/`, `.kilocoderules`, `.roorules`, `.clinerules` and
>   `AGENTS.md`. The rewrite only loads instruction files whose paths you add by
>   hand in settings. Dropping a `.clinerules` file in your repo does nothing.
> - **Workflows are not implemented.** The Workflows sub-tab is a placeholder
>   reading "Not yet implemented", and slash-command handling in chat is still
>   listed as outstanding work. There is no `/design-docs` equivalent yet.
>
> Both facts come from the extension's own bundled docs
> (`docs/agent-behaviour/rules-workflows-subtab-parity.md`). Check whether your
> version has caught up before assuming they still hold.

Placeholders used below:

| Placeholder | Means |
|---|---|
| `<WORKSPACE>` | the folder that holds your repos and the `confluence/` folder |
| `<TOOLS>` | wherever you cloned/copied this project |

---

## 1. Decide where `confluence/` lives

Identical to any other setup. **If you work across several repos**, put it beside
them rather than inside one:

```
<WORKSPACE>/
  confluence/          <- one shared copy
  repo-a/
  repo-b/
```

Then make it visible everywhere with a multi-root workspace — create or edit a
`.code-workspace` file:

```json
{
  "folders": [
    { "path": "repo-a" },
    { "path": "repo-b" },
    { "path": "confluence" }
  ]
}
```

Open that `.code-workspace` file in VS Code.

> If `<WORKSPACE>` is itself a git repo, add `confluence/` to its `.gitignore`.

## 2. Put the rule file somewhere stable

Copy `<TOOLS>/templates/confluence-design-docs.rule.md` to a path that won't move.
Either works:

- **Beside the docs:** `<WORKSPACE>/confluence/AI-RULES.md` — travels with the
  library, obvious to teammates
- **Project-local:** `<repo>/.kilocode/rules/confluence-design-docs.md` — the
  conventional location, and what auto-discovery will use if your version
  supports it

Copying it is enough on its own only if your version auto-discovers. On 7.4.x it
is not — do step 3.

## 3. Register the rule in settings

This is the step that actually makes Kilo Code read it.

1. Open Kilo Code → **Settings** (gear icon)
2. Go to **Agent Behaviour** → **Rules**
3. In the **instruction file path** field, paste the **absolute path** to the
   rule file from step 2
4. Click **Add**

The path appears in the list and is now always active. There is no per-rule
on/off toggle in this version — a path is either listed or removed.

> **Use an absolute path.** Relative paths are ambiguous in multi-root
> workspaces, where they usually resolve against the first root.

Repeat per project if you use project-local rule files. A single shared path
under `<WORKSPACE>/confluence/` avoids that.

## 4. No workflow — ask directly instead

Since `/design-docs` doesn't exist here, put the sequence in your question the
first few times, until you trust the rule:

```
Read confluence/INDEX.md, pick the ONE design item that matches, read that
item's INDEX.md, then open at most 3 pages.

Why is the discount tab empty for prepaid plans?
```

Once the rule is registered and you've seen it behave, plain questions work:

```
Why is the discount tab empty for prepaid plans?
```

**If your Kilo Code version has working workflows**, use
`<TOOLS>/templates/design-docs.workflow.md` — copy it into the workflows
location your version supports, and replace every `<CONFLUENCE_PATH>` with the
absolute path to your `confluence/` folder.

## 5. Turn on auto-approve for reads

Kilo Code chat → **Auto-approve** controls → enable reading files.

Without it you approve every page read by hand. Leave write and execute off —
this workflow only reads.

## 6. Check your model's context window

Settings → your provider → confirm the context window matches the model,
particularly behind a proxy like LiteLLM or OpenRouter where it can't always be
detected. Too low and it truncates mid-page; too high and it overflows silently.

---

## Using it

```
@confluence/INDEX.md

Why is the discount tab empty for prepaid plans?
```

### The one rule

**Never attach the whole `confluence/` folder or a whole `pages/` folder.**
One design item is 150k–400k tokens. The index files exist precisely so the model
opens two or three pages instead.

### What a correct run looks like

1. Reads `confluence/INDEX.md` (~1 KB)
2. Names the design item it picked, and why
3. Reads that item's `INDEX.md` (~3–5k tokens)
4. Opens 2–3 pages
5. Answers, quoting the rule and citing the Confluence URL

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Rule seems ignored | Not registered in settings — this is the common one | Settings → Agent Behaviour → Rules → add the **absolute** path → Add |
| Dropped `.clinerules` / `.kilocoderules` in the repo, nothing happened | 7.4.x doesn't auto-discover | Register the path explicitly (step 3) |
| `/design-docs` does nothing | Workflows and slash commands aren't implemented in 7.4.x | Ask directly, or spell out the steps as in step 4 |
| Kilo Code reads dozens of files | Rule not registered, or ignored | Verify the path is listed under Rules; then say "use confluence/INDEX.md first" once |
| Can't find `confluence/INDEX.md` | Not a workspace root | Add it to `.code-workspace` and reopen the workspace file |
| Approval prompt on every file | Auto-approve off | Enable read auto-approve |
| Context overflows mid-task | Context window misconfigured, or a huge page opened | Check provider settings; check the page's `~N tok` in the index first |

---

## Differences from Cline, at a glance

| | Cline 4.1.x | Kilo Code 7.4.x |
|---|---|---|
| Rule discovery | Auto — `.clinerules` file/dir, `Documents/Cline/Rules` | **Explicit paths only**, added in settings |
| Global rules folder | `Documents/Cline/Rules/` | None — register a path instead |
| Per-rule toggle | Yes | No — listed or removed |
| Workflows / slash commands | Yes — `/design-docs` | **Not implemented** |
| Setup effort | Copy two files | Copy one file, register its path |
