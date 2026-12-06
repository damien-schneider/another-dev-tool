---
name: tour
description: Orient someone in an unfamiliar project - what it is, how it is organized, where to start reading. Use for "what is this project", "give me a tour", "how is this organized", "where do I start".
---

# Project tour

Goal: in one screen, the reader knows what the project does, its main parts, how they connect, and which files to open first.

## Gather (one parallel batch)

- `Glob` for `README*`, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING*`, `docs/*.md` at the root; read the README and any agent instructions (they state conventions).
- Read the manifests that exist: `package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`, `Gemfile`, `pom.xml`, `build.gradle*`, `composer.json`, `*.csproj`. Scripts and dependencies reveal the stack and the entry points.
- `ls` the root, then `git ls-files | cut -d/ -f1 | sort | uniq -c | sort -rn | head -15` to see where the code mass is.

## Then

- Find the entry points: app root, `main`, server bootstrap, CLI parser, route table, command registry. Read just enough of each to name what it wires together.
- Pick 4 to 9 major parts. A part is something with its own responsibility (UI shell, API layer, storage, worker, shared lib), not a folder for its own sake.
- From the Detailed level up, measure a few headline numbers: `git ls-files | wc -l`, `git rev-list --count HEAD`, `git shortlog -sn --no-merges | head -5`, first commit date with `git log --reverse --format=%ad --date=short | head -1`.

## Answer shape

1. One sentence: what the project is for, from its user's point of view.
2. From Standard up, a walkthrough (see "Walkthroughs" in your instructions). Before the block, a one-sentence lead (a second only for the main consequence, never a third); after it, at most a two-sentence note on what you didn't read.
   - The first stop zooms out to the whole repo (focus its top-level folders) and names the major parts.
   - Then one stop per area, 3 to 5 of them, each focused on its folder, with a node on its entry point and a `files`-style "start here" told in the `say`.
   - One stop shows how the areas talk: nodes for the entry points and edges labelled by what crosses between them (a command, an event, a table), focused on those nodes.
   - The last stop zooms back out to the top-level folders and says where to start reading.
3. Below Standard, a `diagram` of the major parts and a `files` block of 4 to 8 "start here" files instead.
4. Detailed and up: a stop with a `chart` of measured numbers, the conventions worth knowing, and what is surprising or non-obvious.
