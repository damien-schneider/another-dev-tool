import { useState } from "react";

import type { PrKey } from "@/lib/review-ipc-types";

const PROJECT_STORAGE_KEY = "another-dev-tool.explain-project";
const REVIEW_STORAGE_KEY = "another-dev-tool.explain-review";

function storedReview(): PrKey | null {
  const stored = window.localStorage.getItem(REVIEW_STORAGE_KEY);
  if (stored === null) {
    return null;
  }
  try {
    const parsed: PrKey = JSON.parse(stored);
    return typeof parsed.host === "string" &&
      typeof parsed.owner === "string" &&
      typeof parsed.repo === "string" &&
      typeof parsed.number === "number"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export interface ExplainSubject {
  /** The folder explained when no review is open. */
  project: string | null;
  review: PrKey | null;
  openProject: (path: string) => void;
  openReview: (key: PrKey) => void;
}

/** What Explain shows: the last project, or a pull request under review; both survive a restart. */
export function useExplainSubject(): ExplainSubject {
  const [project, setProject] = useState(() =>
    window.localStorage.getItem(PROJECT_STORAGE_KEY)
  );
  const [review, setReview] = useState(storedReview);

  return {
    project,
    review,
    openProject: (path) => {
      setProject(path);
      setReview(null);
      window.localStorage.setItem(PROJECT_STORAGE_KEY, path);
      window.localStorage.removeItem(REVIEW_STORAGE_KEY);
    },
    openReview: (key) => {
      setReview(key);
      window.localStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify(key));
    },
  };
}
