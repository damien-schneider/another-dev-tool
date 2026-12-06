---
name: change
description: Explain a set of changes - uncommitted work, a commit, a branch, or a range. Use for "what does this commit do", "explain my changes", "what is different on this branch", "what did this PR change".
---

# Explain a change

Goal: the reader understands what the change does and why, grouped by intent, and what deserves a careful look.

## Find the change

- Uncommitted: `git status --porcelain`, `git diff --stat`, `git diff --cached --stat`.
- A commit: `git show --stat <rev>` (message, author, files), then `git show <rev> -- <path>` per file that matters.
- A pull request this session reviews: use the merge base the session names, `git diff --stat <merge base> HEAD` and `git log --oneline <merge base>..HEAD`; skip the base lookup below.
- A branch: find its base with `git rev-parse --abbrev-ref origin/HEAD` (fall back to `main` or `master`), then `git log --oneline <base>..HEAD` and `git diff --stat <base>...HEAD`. A branch stacked on another feature branch shows that branch's commits too; when `git log` lists commits that aren't this branch's, say the change is overstated and which commits belong elsewhere.
- Read the hunks of the files that carry the intent; skim lockfiles, generated files, and snapshots, and say you did.

## Understand it

- Group hunks by what they achieve (new behaviour, bug fix, refactor, tests, config), not by file.
- For each group: before, after, and why. Read the surrounding code when a hunk alone is ambiguous.
- Flag what a reviewer should check: changed contracts, migrations, removed checks, concurrency, error handling, missing tests.

## Answer shape

Go from what the reader sees to where it lives, one layer at a time, so they can stop at any layer with a true picture.

From Standard up, the answer is a walkthrough (see "Walkthroughs" in your instructions). Before the block, a one-sentence lead (a second only for the main consequence, never a third); after it, at most a two-sentence note on what you didn't read. Its stops, in this order:

1. The claim, framed on the area of the repo the change touches, with `mark` on the files and parts it adds, changes or removes.
2. Before and after: a stop whose `show` is a `compare`, one row per case, with what the user or caller actually gets in each cell (the real text, value or result). Find the real values in the code, the tests or the diff; never invent them. When behaviour doesn't change (a refactor), compare the structure instead: where the code lived before and where it lives now.
3. The intent groups, one stop each, foundations first, consumers next, tests last.
4. How it works: follow one real value through the new code, with an `excerpt` whose `notes` sit on the lines that carry the change, or `steps` with a `value` per stage.
5. Callers and consumers: `Grep` who calls the changed code and what reads its result, add them as nodes, and focus them with edges to the change. Name the callers the change left alone.
6. Zoom out: focus only top-level folders, no node, and say what sits next to them.

Merge stops when the change is small, but keep the compare, the callers and the zoom out. At Gist and Brief, answer in prose: one sentence of what it does, and a `compare` at Brief when behaviour changes.
