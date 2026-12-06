import { useMemo, useState } from "react";

import type {
  ChangedFile,
  FileStatus,
  ReviewSnapshot,
} from "@/lib/review-ipc-types";
import type { WalkthroughMark } from "../../canvas/walkthrough-spec";

const MARKS: Record<FileStatus, WalkthroughMark> = {
  added: "new",
  copied: "new",
  modified: "changed",
  renamed: "changed",
  typeChanged: "changed",
  deleted: "removed",
};

/**
 * The pull request's own file statuses as map marks, which win over what the
 * answer says. Deleted files are no longer in the checkout, so they come
 * back as ghosts where they used to be.
 */
export function reviewMarks(files: readonly ChangedFile[] | null): {
  changes: ReadonlyMap<string, WalkthroughMark>;
  ghosts: readonly string[];
} {
  const changed = files ?? [];
  return {
    changes: new Map(changed.map(({ path, status }) => [path, MARKS[status]])),
    ghosts: changed
      .filter(({ status }) => status === "deleted")
      .map(({ path }) => path),
  };
}

export interface ReviewCanvas {
  /** The checkout the map is drawn from, once the review has one. */
  project: string | null;
  /** The walkthrough playing in place of the diff, or null for the diff. */
  source: string | null;
  changes: ReadonlyMap<string, WalkthroughMark>;
  ghosts: readonly string[];
  open: (source: string) => void;
  close: () => void;
}

export function useReviewCanvas(
  snapshot: ReviewSnapshot | null,
  files: readonly ChangedFile[] | null
): ReviewCanvas {
  const [source, setSource] = useState<string | null>(null);
  const { changes, ghosts } = useMemo(() => reviewMarks(files), [files]);
  return {
    project: snapshot?.checkoutDir ?? null,
    source,
    changes,
    ghosts,
    open: setSource,
    close: () => setSource(null),
  };
}
