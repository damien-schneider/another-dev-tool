import type { DiffLineRange } from "@ctrl-ui/react/lib/diff";
import { useCallback, useRef, useState } from "react";

type Ranges = Readonly<Record<string, readonly DiffLineRange[]>>;

interface Selected {
  head: string | null;
  ranges: Ranges;
  /** The file changed last, where the selection's actions sit. */
  last: string | null;
}

const NONE: Ranges = {};

export interface LineSelection {
  /** Selected ranges by file path. */
  ranges: Ranges;
  last: string | null;
  empty: boolean;
  change: (path: string, next: DiffLineRange[]) => void;
  remove: (path: string, index: number) => void;
  clear: () => void;
  /** Called on the pointer or key event before a change: with ⌘, Ctrl or Shift held, other files keep their lines. */
  noteModifiers: (event: {
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
  }) => void;
}

function withRanges(
  ranges: Ranges,
  path: string,
  next: readonly DiffLineRange[]
): Ranges {
  const { [path]: _replaced, ...others } = ranges;
  return next.length === 0 ? others : { ...others, [path]: next };
}

/** Lines selected across a review's files; a new head starts empty. */
export function useLineSelection(head: string | null): LineSelection {
  const [selected, setSelected] = useState<Selected>({
    head,
    ranges: NONE,
    last: null,
  });
  const adding = useRef(false);
  const current = selected.head === head ? selected : null;
  const ranges = current?.ranges ?? NONE;

  const change = useCallback(
    (path: string, next: DiffLineRange[]) => {
      setSelected((previous) => {
        const base =
          previous.head === head && adding.current ? previous.ranges : NONE;
        return {
          head,
          ranges: withRanges(base, path, next),
          last: next.length === 0 ? null : path,
        };
      });
    },
    [head]
  );

  const remove = useCallback(
    (path: string, index: number) => {
      setSelected((previous) => {
        if (previous.head !== head) {
          return previous;
        }
        const left = (previous.ranges[path] ?? []).filter(
          (_, at) => at !== index
        );
        const next = withRanges(previous.ranges, path, left);
        return {
          head,
          ranges: next,
          last: next[path] ? path : (Object.keys(next).at(-1) ?? null),
        };
      });
    },
    [head]
  );

  const clear = useCallback(
    () => setSelected({ head, ranges: NONE, last: null }),
    [head]
  );

  const noteModifiers = useCallback(
    (event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => {
      adding.current = event.metaKey || event.ctrlKey || event.shiftKey;
    },
    []
  );

  return {
    ranges,
    last: current?.last ?? null,
    empty: Object.keys(ranges).length === 0,
    change,
    remove,
    clear,
    noteModifiers,
  };
}
