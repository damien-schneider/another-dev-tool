import type {
  CodeDiffAnnotation,
  DiffLinePoint,
} from "@ctrl-ui/react/lib/diff";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@ctrl-ui/react/ui/collapsible";
import { Markdown } from "@ctrl-ui/react/ui/markdown";
import { Text } from "@ctrl-ui/react/ui/typography";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
} from "react";

import type {
  CodeSelection,
  ReviewSnapshot,
  ReviewThread,
} from "@/lib/review-ipc-types";

import { openOnGithub } from "../github-link";
import type { LineSelection } from "../use-line-selection";
import type { ReviewFiles } from "../use-review-files";
import { type DiffNote, SelectionBar, ThreadNote } from "./diff-annotations";
import { type DiffOptions, FileSection } from "./file-section";

/** A selected range with the lines it covers, as asked about. */
export interface Picked {
  path: string;
  index: number;
  selection: CodeSelection;
}

const TYPING = "input, textarea, select, [contenteditable='true']";

function lastPoint(selection: CodeSelection): DiffLinePoint | null {
  const line = selection.lines.at(-1);
  if (line?.new !== undefined) {
    return { side: "new", line: line.new };
  }
  return line?.old === undefined ? null : { side: "old", line: line.old };
}

const pointKey = (point: DiffLinePoint) => `${point.side}:${point.line}`;

function threadNotes(
  path: string,
  head: string,
  threads: readonly ReviewThread[]
): CodeDiffAnnotation<DiffNote>[] {
  const byPoint: Record<
    string,
    { at: DiffLinePoint; threads: ReviewThread[] }
  > = {};
  for (const thread of threads) {
    for (const selection of thread.selections) {
      const at =
        selection.path === path && selection.head === head
          ? lastPoint(selection)
          : null;
      if (at) {
        const key = pointKey(at);
        byPoint[key] ??= { at, threads: [] };
        if (!byPoint[key].threads.includes(thread)) {
          byPoint[key].threads.push(thread);
        }
      }
    }
  }
  return Object.entries(byPoint).map(([key, note]) => ({
    at: note.at,
    key: `threads-${key}`,
    data: { kind: "threads", threads: note.threads },
  }));
}

export interface DiffPageProps {
  snapshot: ReviewSnapshot;
  head: string;
  files: ReviewFiles;
  options: DiffOptions;
  selection: LineSelection;
  picked: readonly Picked[];
  threads: readonly ReviewThread[];
  /** Asking waits for the code to be ready, or for the current answer. */
  locked: boolean;
  current: string | null;
  /** The file worked in: clicked, or reached with ] and [. */
  onCurrentChange: (path: string) => void;
  /** Scrolls to a file, for ] and [. */
  onNavigate: (path: string) => void;
  onAsk: (prompt: string) => void;
  onCompose: () => void;
  onOpenConversation: (conversationId: string) => void;
  scrollRef: RefObject<HTMLElement | null>;
}

/** The pull request's description and every changed file, one under the other. */
export function DiffPage({
  snapshot,
  head,
  files,
  options,
  selection,
  picked,
  threads,
  locked,
  current,
  onCurrentChange,
  onNavigate,
  onAsk,
  onCompose,
  onOpenConversation,
  scrollRef,
}: DiffPageProps) {
  const list = files.files ?? [];
  const lastPicked = picked.findLast((each) => each.path === selection.last);

  const notesFor = (path: string) => {
    const notes = threadNotes(path, head, threads);
    const at =
      lastPicked?.path === path ? lastPoint(lastPicked.selection) : null;
    return at
      ? [
          ...notes,
          { at, key: "selection", data: { kind: "selection" } } as const,
        ]
      : notes;
  };

  const renderNote = (note: CodeDiffAnnotation<DiffNote>): ReactNode =>
    note.data.kind === "threads" ? (
      <ThreadNote onOpen={onOpenConversation} threads={note.data.threads} />
    ) : (
      <SelectionBar
        locked={locked}
        onAsk={onAsk}
        onClear={selection.clear}
        onCompose={onCompose}
        onOpenGithub={() => {
          if (lastPicked) {
            openOnGithub(
              snapshot.pull.url,
              lastPicked.path,
              lastPicked.selection
            ).catch(() => undefined);
          }
        }}
      />
    );

  const move = (by: number) => {
    const at = list.findIndex((file) => file.path === current);
    const next = list[Math.min(Math.max(at + by, 0), list.length - 1)];
    if (next) {
      onNavigate(next.path);
    }
  };

  const keys: Record<string, () => void> = {
    "]": () => move(1),
    "[": () => move(-1),
    v: () => {
      const file = list.find((each) => each.path === current);
      if (file) {
        files.setViewed(file, !file.viewed);
      }
    },
    a: onCompose,
    Escape: selection.clear,
  };

  const press = useEffectEvent((event: KeyboardEvent) => {
    const run = keys[event.key];
    const typing =
      event.target instanceof Element && event.target.closest(TYPING);
    if (run && !typing && !(event.metaKey || event.ctrlKey || event.altKey)) {
      event.preventDefault();
      run();
    }
  });

  const point = useEffectEvent((event: PointerEvent) => {
    selection.noteModifiers(event);
    const section =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("section[data-path]")
        : null;
    if (section?.dataset.path) {
      onCurrentChange(section.dataset.path);
    }
  });

  const noteKeys = useEffectEvent((event: KeyboardEvent) =>
    selection.noteModifiers(event)
  );

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) {
      return;
    }
    const onKey = (event: KeyboardEvent) => press(event);
    const onKeyCapture = (event: KeyboardEvent) => noteKeys(event);
    const onPointer = (event: PointerEvent) => point(event);
    node.addEventListener("keydown", onKey);
    node.addEventListener("keydown", onKeyCapture, true);
    node.addEventListener("pointerdown", onPointer, true);
    return () => {
      node.removeEventListener("keydown", onKey);
      node.removeEventListener("keydown", onKeyCapture, true);
      node.removeEventListener("pointerdown", onPointer, true);
    };
  }, [scrollRef]);

  return (
    <section
      aria-label="Changes"
      className="min-h-0 flex-1 overflow-y-auto outline-none"
      ref={scrollRef}
      tabIndex={-1}
    >
      {snapshot.pull.body.trim() ? (
        <div className="border-border border-b px-4 py-2">
          <Collapsible>
            <CollapsibleTrigger>
              <Text size="label" weight="medium">
                Description
              </Text>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <Markdown content={snapshot.pull.body} mode="static" />
            </CollapsibleContent>
          </Collapsible>
        </div>
      ) : null}
      {files.error ? (
        <Text as="p" className="mx-4 my-3" size="label" tone="danger">
          {files.error}
        </Text>
      ) : null}
      {list.map((file) => (
        <FileSection
          annotations={notesFor(file.path)}
          file={file}
          heldBack={files.heldBack(file)}
          key={file.path}
          onOpenChange={(open) => files.setOpen(file, open)}
          onOpenGithub={() => {
            openOnGithub(snapshot.pull.url, file.path).catch(() => undefined);
          }}
          onSelectedChange={(next) => selection.change(file.path, next)}
          onViewedChange={(viewed) => files.setViewed(file, viewed)}
          open={files.isOpen(file)}
          options={options}
          renderAnnotation={renderNote}
          selected={selection.ranges[file.path] ?? []}
          texts={files.texts[file.path]}
        />
      ))}
      {files.files?.length === 0 ? (
        <Text as="p" className="mx-4 my-3" size="label" tone="muted">
          No changes in this range.
        </Text>
      ) : null}
    </section>
  );
}
