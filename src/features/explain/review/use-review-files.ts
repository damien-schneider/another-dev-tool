import { useCallback, useEffect, useRef, useState } from "react";

import {
  reviewChanges,
  reviewFiles,
  reviewSetViewed,
  toIpcError,
} from "@/lib/ipc";
import type {
  ChangedFile,
  FileTexts,
  ReviewRange,
  ReviewSnapshot,
} from "@/lib/review-ipc-types";

const LARGE_FILE_LINES = 1500;
const HUGE_PR_FILES = 300;
const HUGE_PR_LINES = 20_000;
const MAX_FILES_PER_READ = 100;
const LOCKFILE =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|bun\.lockb?|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|Gemfile\.lock|poetry\.lock|uv\.lock|composer\.lock|go\.sum|Podfile\.lock|flake\.lock)$/;

export interface ReviewFiles {
  files: ChangedFile[] | null;
  error: string | null;
  texts: Readonly<Record<string, FileTexts>>;
  /** Why a file starts collapsed, when it does for more than being viewed. */
  heldBack: (file: ChangedFile) => string | null;
  isOpen: (file: ChangedFile) => boolean;
  setOpen: (file: ChangedFile, open: boolean) => void;
  setViewed: (file: ChangedFile, viewed: boolean) => void;
}

interface Loaded {
  identity: string;
  files: ChangedFile[] | null;
  error: string | null;
  texts: Record<string, FileTexts>;
  open: Record<string, boolean>;
}

const rangeKey = (range: ReviewRange) =>
  range.kind === "commit" ? `commit:${range.sha}` : range.kind;

/** Changed files of a review in a range, their texts read as they open, and which were viewed. */
export function useReviewFiles(
  snapshot: ReviewSnapshot | null,
  range: ReviewRange
): ReviewFiles {
  const readable =
    snapshot !== null &&
    snapshot.sourceDir !== null &&
    snapshot.headOid !== null &&
    snapshot.mergeBase !== null;
  const identity = readable
    ? `${snapshot.id}:${snapshot.headOid}:${snapshot.mergeBase}:${rangeKey(range)}`
    : null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const requested = useRef<{ identity: string; paths: Set<string> } | null>(
    null
  );
  const reviewId = snapshot?.id ?? null;
  const rangeRef = useRef(range);
  rangeRef.current = range;

  const shown = loaded !== null && loaded.identity === identity ? loaded : null;
  const files = shown?.files ?? null;
  const huge =
    files !== null &&
    (files.length > HUGE_PR_FILES ||
      files.reduce((sum, file) => sum + file.additions + file.deletions, 0) >
        HUGE_PR_LINES);

  const heldBack = useCallback(
    (file: ChangedFile) => {
      if (file.generated) {
        return "Generated file";
      }
      if (LOCKFILE.test(file.path)) {
        return "Lockfile";
      }
      if (file.additions + file.deletions > LARGE_FILE_LINES) {
        return "Large diff";
      }
      return huge ? "Large pull request" : null;
    },
    [huge]
  );

  const isOpen = useCallback(
    (file: ChangedFile) =>
      shown?.open[file.path] ?? (!file.viewed && heldBack(file) === null),
    [shown, heldBack]
  );

  useEffect(() => {
    if (identity === null || reviewId === null) {
      return;
    }
    let live = true;
    requested.current = { identity, paths: new Set() };
    setLoaded({ identity, files: null, error: null, texts: {}, open: {} });
    reviewChanges(reviewId, rangeRef.current)
      .then((found) => {
        if (live) {
          setLoaded((current) =>
            current?.identity === identity
              ? { ...current, files: found }
              : current
          );
        }
      })
      .catch((cause) => {
        if (live) {
          setLoaded((current) =>
            current?.identity === identity
              ? { ...current, error: toIpcError(cause).message }
              : current
          );
        }
      });
    return () => {
      live = false;
    };
  }, [identity, reviewId]);

  useEffect(() => {
    const asked = requested.current;
    if (
      reviewId === null ||
      files === null ||
      asked === null ||
      asked.identity !== identity
    ) {
      return;
    }
    const missing = files.filter(
      (file) => isOpen(file) && !asked.paths.has(file.path)
    );
    for (let at = 0; at < missing.length; at += MAX_FILES_PER_READ) {
      const batch = missing.slice(at, at + MAX_FILES_PER_READ);
      for (const file of batch) {
        asked.paths.add(file.path);
      }
      reviewFiles(
        reviewId,
        rangeRef.current,
        batch.map((file) => ({ path: file.path, oldPath: file.oldPath }))
      )
        .then((read) =>
          setLoaded((current) =>
            current?.identity === asked.identity
              ? {
                  ...current,
                  texts: {
                    ...current.texts,
                    ...Object.fromEntries(
                      read.map((texts) => [texts.path, texts])
                    ),
                  },
                }
              : current
          )
        )
        .catch((cause) => {
          for (const file of batch) {
            asked.paths.delete(file.path);
          }
          setLoaded((current) =>
            current?.identity === asked.identity
              ? { ...current, error: toIpcError(cause).message }
              : current
          );
        });
    }
  }, [files, identity, isOpen, reviewId]);

  const setOpen = useCallback((file: ChangedFile, open: boolean) => {
    setLoaded(
      (current) =>
        current && { ...current, open: { ...current.open, [file.path]: open } }
    );
  }, []);

  const setViewed = useCallback(
    (file: ChangedFile, viewed: boolean) => {
      if (reviewId === null) {
        return;
      }
      setLoaded(
        (current) =>
          current && {
            ...current,
            files:
              current.files?.map((each) =>
                each.path === file.path ? { ...each, viewed } : each
              ) ?? null,
            open: { ...current.open, [file.path]: !viewed },
          }
      );
      reviewSetViewed(
        reviewId,
        file.path,
        viewed ? (file.headBlob ?? "") : null
      ).catch(() => undefined);
    },
    [reviewId]
  );

  return {
    files,
    error: shown?.error ?? null,
    texts: shown?.texts ?? {},
    heldBack,
    isOpen,
    setOpen,
    setViewed,
  };
}
