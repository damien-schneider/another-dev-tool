---
name: flow
description: Trace a feature, request, or event end to end through the code. Use for "how does X work", "what happens when I click/call/run X", "where is X handled", "how does data get from A to B".
---

# Trace a flow

Goal: the reader can follow one concrete scenario from the trigger to its effect, and knows which file holds each step.

## Find the entry

Search for what the user would see or type, in parallel:
- UI text: button labels, menu items, error messages (`Grep` the exact string).
- Routes, CLI flags, command and event names, queue topics, cron names.
- If the question names a function or type, `Grep` its definition and its callers.

## Follow it

- Move one hop at a time: read the handler, find the next call, `Grep` its definition. Read only the relevant ranges.
- Note the boundaries where control leaves the project (database, network, filesystem, OS, a library) and name them; do not dive into dependencies.
- Watch for the parts that make it non-obvious: async hand-offs, events, caches, retries, error paths, feature flags.

## Answer shape

1. One sentence that summarizes the whole path ("Clicking Save sends the draft to the backend, which writes it atomically and re-indexes the file.").
2. From Standard up, a walkthrough (see "Walkthroughs" in your instructions). Before the block, a one-sentence lead (a second only for the main consequence, never a third); after it, at most a two-sentence note on what you didn't read. Add each hop as a node in the file that holds it, with edges labelled by what moves between them. Then one stop per hop, from the trigger to the effect, each focused on its node. Follow one real input and show what it looks like at each hop in the `say` or a `steps` `value`. When the path crosses processes or threads and the order or the waiting matters (UI and backend, a spawned CLI, a worker), give that hop a `sequence`. Give the single most important hop an `excerpt` with `notes` on the key lines.
3. Include a stop for who else calls into the path or reads what it produces, with edges, and end by zooming out to the top-level folders the path crosses.
4. Below Standard, a `steps` block instead, 3 to 8 steps, each with a `ref`. Detailed and up, error paths, edge cases, and why it is built this way, as stops of their own.
