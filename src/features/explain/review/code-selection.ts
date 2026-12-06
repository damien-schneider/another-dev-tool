import {
  buildDiffFromFiles,
  type DiffLineRange,
  linesInRange,
} from "@ctrl-ui/react/lib/diff";

import { pathName } from "@/features/library/library-paths";
import type {
  ChangedFile,
  CodeSelection,
  FileSide,
  FileTexts,
} from "@/lib/review-ipc-types";

export const sideText = (side: FileSide) =>
  side.kind === "text" ? side.text : "";

/** The lines a range covers, read from the same diff the file renders, so numbers and text match what was selected. */
export function toCodeSelections(
  file: ChangedFile,
  texts: FileTexts,
  ranges: readonly DiffLineRange[],
  head: string,
  ignoreWhitespace: boolean
): CodeSelection[] {
  const diff = buildDiffFromFiles(sideText(texts.old), sideText(texts.new), {
    name: file.path,
    ignoreWhitespace,
  });
  return ranges
    .map((range) => ({
      path: file.path,
      ...(file.oldPath === null ? {} : { oldPath: file.oldPath }),
      head,
      lines: linesInRange(diff, range).map((line) => ({
        kind: line.type,
        ...(line.oldNo === undefined ? {} : { old: line.oldNo }),
        ...(line.newNo === undefined ? {} : { new: line.newNo }),
        text: line.text,
      })),
    }))
    .filter((selection) => selection.lines.length > 0);
}

function span(numbers: number[]) {
  const first = Math.min(...numbers);
  const last = Math.max(...numbers);
  return first === last ? `Line ${first}` : `Lines ${first}–${last}`;
}

/** "cart.ts · Lines 41–45"; lines only on the old side read "Old lines". */
export function selectionLabel(selection: CodeSelection) {
  const added = selection.lines.flatMap((line) =>
    line.new === undefined ? [] : [line.new]
  );
  const removed = selection.lines.flatMap((line) =>
    line.old === undefined ? [] : [line.old]
  );
  const lines =
    added.length > 0 ? span(added) : `Old ${span(removed).toLowerCase()}`;
  return `${pathName(selection.path)} · ${lines}`;
}
