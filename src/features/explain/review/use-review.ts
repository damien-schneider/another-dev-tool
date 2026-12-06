import { useCallback, useEffect, useRef, useState } from "react";

import { onReviewProgress } from "@/lib/events";
import {
  type IpcError,
  reviewCancel,
  reviewCheck,
  reviewChooseSource,
  reviewGet,
  reviewOpen,
  reviewTouch,
  reviewUpdate,
  toIpcError,
} from "@/lib/ipc";
import type {
  PrKey,
  ReviewCheck,
  ReviewProgress,
  ReviewSnapshot,
  ReviewStage,
  SourceChoice,
} from "@/lib/review-ipc-types";

const CHECK_EVERY_MS = 120_000;
const TOUCH_EVERY_MS = 600_000;

/** Order within one preparation: a call's reply and the events sent while it ran can arrive in either order. */
const RANK: Record<ReviewStage, number> = {
  idle: 0,
  locating: 1,
  downloading: 2,
  fetching: 3,
  reading: 4,
  checkingOut: 5,
  ready: 6,
  needsSource: 6,
  failed: 6,
};

/** From these stages on the stored review has its commits, so the snapshot is read again. */
const gainedCommits = (stage: ReviewStage) =>
  stage === "checkingOut" || stage === "ready";

export interface UseReview {
  snapshot: ReviewSnapshot | null;
  progress: ReviewProgress | null;
  /** Opening failed before there was a review to show: no `gh`, signed out, no such pull request. */
  error: IpcError | null;
  check: ReviewCheck | null;
  updating: boolean;
  updateError: string | null;
  reopen: () => void;
  chooseSource: (choice: SourceChoice) => Promise<void>;
  cancel: () => Promise<void>;
  /** Moves the checkout to the pull request's current head; resolves `true` once it did. */
  update: () => Promise<boolean>;
}

interface Opened {
  key: PrKey;
  snapshot: ReviewSnapshot;
  progress: ReviewProgress;
  check: ReviewCheck | null;
}

function latest(reply: ReviewProgress, during: ReviewProgress[]) {
  return during
    .filter((event) => event.reviewId === reply.reviewId)
    .reduce(
      (best, event) => (RANK[event.stage] >= RANK[best.stage] ? event : best),
      reply
    );
}

const whenVisible = (run: () => void) => () => {
  if (document.visibilityState === "visible") {
    run();
  }
};

export function useReview(key: PrKey | null): UseReview {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [failure, setFailure] = useState<{
    key: PrKey;
    error: IpcError;
  } | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const inFlight = useRef<ReviewProgress[] | null>(null);
  const wanted = useRef(key);
  wanted.current = key;
  const openedRef = useRef(opened);
  openedRef.current = opened;

  const current = opened !== null && opened.key === key ? opened : null;
  const id = current?.snapshot.id ?? null;
  const reviewing = key !== null;

  const reread = useCallback((reviewId: number) => {
    reviewGet(reviewId)
      .then((snapshot) =>
        setOpened((shown) =>
          shown?.snapshot.id === reviewId ? { ...shown, snapshot } : shown
        )
      )
      .catch(() => undefined);
  }, []);

  const track = useCallback(
    async (target: PrKey, call: () => Promise<ReviewSnapshot>) => {
      const during: ReviewProgress[] = [];
      inFlight.current = during;
      try {
        const snapshot = await call();
        if (wanted.current !== target) {
          return;
        }
        const progress = latest(snapshot.progress, during);
        setOpened((shown) => ({
          key: target,
          snapshot,
          progress,
          check: shown?.snapshot.id === snapshot.id ? shown.check : null,
        }));
        if (progress !== snapshot.progress && gainedCommits(progress.stage)) {
          reread(snapshot.id);
        }
      } finally {
        if (inFlight.current === during) {
          inFlight.current = null;
        }
      }
    },
    [reread]
  );

  const open = useCallback(
    (target: PrKey) => {
      track(target, () => reviewOpen(target)).catch((cause) => {
        if (wanted.current === target) {
          setFailure({ key: target, error: toIpcError(cause) });
        }
      });
    },
    [track]
  );

  useEffect(() => {
    if (!reviewing) {
      return;
    }
    const stop = onReviewProgress((event) => {
      if (inFlight.current) {
        inFlight.current.push(event);
        return;
      }
      if (openedRef.current?.snapshot.id !== event.reviewId) {
        return;
      }
      setOpened((shown) =>
        shown && shown.snapshot.id === event.reviewId
          ? { ...shown, progress: event }
          : shown
      );
      if (gainedCommits(event.stage)) {
        reread(event.reviewId);
      }
    });
    return () => {
      stop.then((unlisten) => unlisten());
    };
  }, [reread, reviewing]);

  useEffect(() => {
    if (key !== null) {
      open(key);
    }
  }, [key, open]);

  useEffect(() => {
    if (id === null) {
      return;
    }
    const check = whenVisible(() => {
      reviewCheck(id)
        .then((found) =>
          setOpened((shown) =>
            shown?.snapshot.id === id
              ? {
                  ...shown,
                  check: found,
                  snapshot: {
                    ...shown.snapshot,
                    pull: found.pull,
                    offline: found.offline,
                  },
                }
              : shown
          )
        )
        .catch(() => undefined);
    });
    const touch = whenVisible(() => {
      reviewTouch(id).catch(() => undefined);
    });
    check();
    const checking = window.setInterval(check, CHECK_EVERY_MS);
    const touching = window.setInterval(touch, TOUCH_EVERY_MS);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(checking);
      window.clearInterval(touching);
      window.removeEventListener("focus", check);
    };
  }, [id]);

  const chooseSource = useCallback(
    async (choice: SourceChoice) => {
      const shown = openedRef.current;
      if (shown !== null) {
        await track(shown.key, () =>
          reviewChooseSource(shown.snapshot.id, choice)
        );
      }
    },
    [track]
  );

  const cancel = useCallback(async () => {
    if (id !== null) {
      await reviewCancel(id);
    }
  }, [id]);

  const update = useCallback(async () => {
    if (id === null) {
      return false;
    }
    setUpdating(true);
    setUpdateError(null);
    try {
      const snapshot = await reviewUpdate(id);
      setOpened((shown) =>
        shown?.snapshot.id === id
          ? { ...shown, snapshot, progress: snapshot.progress, check: null }
          : shown
      );
      return true;
    } catch (cause) {
      setUpdateError(toIpcError(cause).message);
      return false;
    } finally {
      setUpdating(false);
    }
  }, [id]);

  const reopen = useCallback(() => {
    setFailure(null);
    if (wanted.current !== null) {
      open(wanted.current);
    }
  }, [open]);

  return {
    snapshot: current?.snapshot ?? null,
    progress: current?.progress ?? null,
    error: failure !== null && failure.key === key ? failure.error : null,
    check: current?.check ?? null,
    updating,
    updateError,
    reopen,
    chooseSource,
    cancel,
    update,
  };
}
