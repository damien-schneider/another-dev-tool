import { Button } from "@ctrl-ui/react/ui/button";
import { Text } from "@ctrl-ui/react/ui/typography";
import { RefreshCw } from "lucide-react";

import type { ReviewCheck } from "@/lib/review-ipc-types";

import type { UseReview } from "../use-review";

function headLabel(check: ReviewCheck) {
  if (!check.headChanged) {
    return null;
  }
  if (check.newCommits === null) {
    return "Force-pushed";
  }
  return `${check.newCommits} new ${check.newCommits === 1 ? "commit" : "commits"}`;
}

function changeLabel(check: ReviewCheck) {
  const base = check.baseChanged
    ? `Base changed to ${check.pull.baseRefName}`
    : null;
  return [headLabel(check), base].filter(Boolean).join(" · ");
}

/** Shown when the pull request moved on since its copy was made. */
export function UpdateBanner({
  review,
  answering,
  onUpdated,
}: {
  review: UseReview;
  /** An answer is streaming; the copy can't move under it. */
  answering: boolean;
  onUpdated: () => void;
}) {
  const { check } = review;
  if (!(check && (check.headChanged || check.baseChanged))) {
    return null;
  }
  const waiting = answering && !review.updating;

  return (
    <div
      className="border-border bg-muted/40 flex shrink-0 items-center gap-3 border-b px-4 py-1.5"
      role="status"
    >
      <Text className="min-w-0 flex-1 truncate" size="label">
        {changeLabel(check)}
      </Text>
      {review.updateError ? (
        <Text className="min-w-0 truncate" size="label" tone="danger">
          {review.updateError}
        </Text>
      ) : null}
      {waiting ? (
        <Text className="shrink-0" size="label" tone="muted">
          Available once the answer finishes
        </Text>
      ) : null}
      <Button
        disabled={answering || review.updating}
        onClick={async () => {
          if (await review.update()) {
            onUpdated();
          }
        }}
        size="sm"
        variant="surface"
      >
        <RefreshCw />
        {review.updating ? "Updating…" : "Update"}
      </Button>
    </div>
  );
}
