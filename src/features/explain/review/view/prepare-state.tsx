import { Button } from "@ctrl-ui/react/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@ctrl-ui/react/ui/empty";
import { Spinner } from "@ctrl-ui/react/ui/spinner";
import { Text } from "@ctrl-ui/react/ui/typography";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Check,
  Circle,
  CircleAlert,
  CloudDownload,
  FolderOpen,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { formatSize } from "@/lib/format-size";
import { reviewDiscard, toIpcError } from "@/lib/ipc";
import type { ReviewStage, SourceChoice } from "@/lib/review-ipc-types";

import { prLabel } from "../pr-link";
import type { UseReview } from "../use-review";

const STEPS = [
  { stage: "locating", label: "Finding a copy on this Mac" },
  { stage: "downloading", label: "Downloading a light copy" },
  { stage: "fetching", label: "Fetching the pull request" },
  { stage: "reading", label: "Reading changes" },
  { stage: "checkingOut", label: "Getting the code ready" },
] as const satisfies readonly { stage: ReviewStage; label: string }[];

const ORDER: readonly ReviewStage[] = STEPS.map((step) => step.stage);

type StepState = "done" | "current" | "pending";

const STEP_ICONS: Record<StepState, ReactNode> = {
  done: <Check aria-hidden="true" className="text-success-text size-4" />,
  current: <Spinner size="sm" />,
  pending: (
    <Circle aria-hidden="true" className="text-muted-foreground size-4" />
  ),
};

const FAILURES: Record<string, { title: string; description: string }> = {
  gh_missing: {
    title: "Install the GitHub CLI",
    description:
      "Pull requests are read through gh. Install it with “brew install gh”, then try again.",
  },
  gh_signed_out: {
    title: "Sign in to GitHub",
    description: "Run “gh auth login” in a terminal, then try again.",
  },
  cancelled: {
    title: "Stopped",
    description: "Nothing was kept from this attempt.",
  },
};

interface FailureProps {
  title: string;
  description: string;
  retryLabel: string;
  onRetry: () => void;
}

function stepState(position: number, stage: ReviewStage): StepState {
  const at = ORDER.indexOf(stage);
  if (position === at) {
    return "current";
  }
  return at > position || stage === "ready" ? "done" : "pending";
}

function Steps({ stage }: { stage: ReviewStage }) {
  return (
    <ol className="flex flex-col gap-2">
      {STEPS.map((step, position) => {
        if (step.stage === "downloading" && stage !== "downloading") {
          return null;
        }
        const state = stepState(position, stage);
        return (
          <li className="flex items-center gap-2" key={step.stage}>
            {STEP_ICONS[state]}
            <Text size="label" tone={state === "pending" ? "muted" : "default"}>
              {step.label}
            </Text>
          </li>
        );
      })}
    </ol>
  );
}

function failureOf(
  review: UseReview,
  onDiscardFailed: (message: string) => void
): FailureProps | null {
  const { snapshot, progress, error } = review;
  if (error && !snapshot) {
    const known = FAILURES[error.code];
    return {
      title: known?.title ?? "Couldn't open this pull request",
      description: known?.description ?? error.message,
      retryLabel: "Try again",
      onRetry: review.reopen,
    };
  }
  if (progress?.stage !== "failed" || !snapshot) {
    return null;
  }
  if (progress.code === "conflict") {
    return {
      title: "This review was edited",
      description:
        "Its copy has edits that aren't saved anywhere else. Discard them to show the latest version.",
      retryLabel: "Discard edits",
      onRetry: () => {
        reviewDiscard(snapshot.id)
          .then(review.reopen)
          .catch((cause) => onDiscardFailed(toIpcError(cause).message));
      },
    };
  }
  const known = progress.code ? FAILURES[progress.code] : undefined;
  return {
    title: known?.title ?? "Couldn't prepare this review",
    description:
      known?.description ?? progress.message ?? "Something went wrong.",
    retryLabel: progress.code === "cancelled" ? "Start again" : "Try again",
    onRetry: review.reopen,
  };
}

async function chooseClone(repo: string) {
  const picked = await openDialog({
    directory: true,
    title: `Choose your copy of ${repo}`,
  });
  return typeof picked === "string" ? picked : null;
}

function SourceChoices({
  repo,
  size,
  note,
  onChoose,
}: {
  repo: string;
  size: number | undefined;
  note: string | null;
  onChoose: (choice: SourceChoice) => void;
}) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia>
          <FolderOpen />
        </EmptyMedia>
        <EmptyTitle>{`No copy of ${repo} on this Mac`}</EmptyTitle>
        <EmptyDescription>
          Choose your clone, or download a light copy with only what this review
          needs. A light copy is deleted with the review.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row flex-wrap justify-center gap-2">
        <Button
          onClick={() => onChoose({ kind: "light" })}
          size="sm"
          variant="surface"
        >
          <CloudDownload />
          {size
            ? `Download a light copy (~${formatSize(size)})`
            : "Download a light copy"}
        </Button>
        <Button
          onClick={async () => {
            const path = await chooseClone(repo);
            if (path) {
              onChoose({ kind: "folder", path });
            }
          }}
          size="sm"
          variant="ghost"
        >
          <FolderOpen />
          Choose folder…
        </Button>
        {note ? (
          <Text className="w-full text-center" size="label" tone="danger">
            {note}
          </Text>
        ) : null}
      </EmptyContent>
    </Empty>
  );
}

function Failure({
  failure,
  note,
}: {
  failure: FailureProps;
  note: string | null;
}) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia>
          <CircleAlert />
        </EmptyMedia>
        <EmptyTitle>{failure.title}</EmptyTitle>
        <EmptyDescription>{failure.description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="items-center gap-2">
        <Button onClick={failure.onRetry} size="sm" variant="surface">
          {failure.retryLabel}
        </Button>
        {note ? (
          <Text size="label" tone="danger">
            {note}
          </Text>
        ) : null}
      </EmptyContent>
    </Empty>
  );
}

/** Everything before the diff can show: steps, the copy choice, and why it stopped. */
export function PrepareState({ review }: { review: UseReview }) {
  const [note, setNote] = useState<string | null>(null);
  const { snapshot, progress } = review;
  const failure = failureOf(review, setNote);

  if (failure) {
    return <Failure failure={failure} note={note} />;
  }
  if (progress?.stage === "needsSource" && snapshot) {
    return (
      <SourceChoices
        note={note}
        onChoose={(choice) => {
          setNote(null);
          review
            .chooseSource(choice)
            .catch((cause) => setNote(toIpcError(cause).message));
        }}
        repo={`${snapshot.key.owner}/${snapshot.key.repo}`}
        size={progress.size}
      />
    );
  }
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>
          {snapshot
            ? `Preparing ${prLabel(snapshot.key)}`
            : "Opening the pull request"}
        </EmptyTitle>
      </EmptyHeader>
      <EmptyContent className="items-center gap-4">
        <Steps stage={progress?.stage ?? "locating"} />
        {snapshot ? (
          <Button onClick={() => review.cancel()} size="sm" variant="ghost">
            Cancel
          </Button>
        ) : null}
      </EmptyContent>
    </Empty>
  );
}
