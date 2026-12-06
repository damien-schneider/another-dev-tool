import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@ctrl-ui/react/ui/dropdown-menu";
import { Toggle, ToggleGroup } from "@ctrl-ui/react/ui/toggle";
import { Text } from "@ctrl-ui/react/ui/typography";
import { ChevronDown, PanelLeft, Settings2 } from "lucide-react";
import { useState } from "react";

import { reviewCommits } from "@/lib/ipc";
import type {
  ChangedFile,
  ReviewCommit,
  ReviewRange,
} from "@/lib/review-ipc-types";
import { IconButton } from "@/shared/components/icon-button";

import type { DiffOptions } from "./file-section";

const SHORT_SHA = 7;

const rangeValue = (range: ReviewRange) =>
  range.kind === "commit" ? `commit:${range.sha}` : range.kind;

function rangeOf(value: string): ReviewRange {
  if (value.startsWith("commit:")) {
    return { kind: "commit", sha: value.slice("commit:".length) };
  }
  return value === "sinceSeen" ? { kind: "sinceSeen" } : { kind: "all" };
}

function rangeLabel(range: ReviewRange, commits: readonly ReviewCommit[]) {
  if (range.kind === "all") {
    return "All changes";
  }
  if (range.kind === "sinceSeen") {
    return "Since your last visit";
  }
  const commit = commits.find((each) => each.sha === range.sha);
  return commit ? commit.subject : `Commit ${range.sha.slice(0, SHORT_SHA)}`;
}

function RangeMenu({
  reviewId,
  range,
  offerSinceSeen,
  onRangeChange,
}: {
  reviewId: number;
  range: ReviewRange;
  offerSinceSeen: boolean;
  onRangeChange: (range: ReviewRange) => void;
}) {
  const [commits, setCommits] = useState<ReviewCommit[]>([]);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) {
          reviewCommits(reviewId)
            .then(setCommits)
            .catch(() => setCommits([]));
        }
      }}
    >
      <DropdownMenuTrigger className="min-w-0" size="sm" variant="ghost">
        <span className="truncate">{rangeLabel(range, commits)}</span>
        <ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuRadioGroup
          onValueChange={(value: string) => onRangeChange(rangeOf(value))}
          value={rangeValue(range)}
        >
          <DropdownMenuRadioItem value="all">All changes</DropdownMenuRadioItem>
          {offerSinceSeen ? (
            <DropdownMenuRadioItem value="sinceSeen">
              Since your last visit
            </DropdownMenuRadioItem>
          ) : null}
          {commits.length > 0 ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Commits</DropdownMenuLabel>
              {commits.map((commit) => (
                <DropdownMenuRadioItem
                  key={commit.sha}
                  value={`commit:${commit.sha}`}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{commit.subject}</span>
                    <Text mono size="caption" tone="muted">
                      {`${commit.sha.slice(0, SHORT_SHA)} · ${commit.author}`}
                    </Text>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </>
          ) : null}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DiffToolbar({
  reviewId,
  files,
  range,
  offerSinceSeen,
  onRangeChange,
  options,
  onOptionsChange,
  treeShown,
  onTreeShownChange,
}: {
  reviewId: number;
  files: readonly ChangedFile[] | null;
  range: ReviewRange;
  offerSinceSeen: boolean;
  onRangeChange: (range: ReviewRange) => void;
  options: DiffOptions;
  onOptionsChange: (change: Partial<DiffOptions>) => void;
  treeShown: boolean;
  onTreeShownChange: (shown: boolean) => void;
}) {
  const added = files?.reduce((sum, file) => sum + file.additions, 0) ?? 0;
  const removed = files?.reduce((sum, file) => sum + file.deletions, 0) ?? 0;

  return (
    <div className="border-border flex shrink-0 items-center gap-2 border-b px-2 py-1">
      <IconButton
        aria-pressed={treeShown}
        label={treeShown ? "Hide files" : "Show files"}
        onClick={() => onTreeShownChange(!treeShown)}
      >
        <PanelLeft />
      </IconButton>
      <RangeMenu
        offerSinceSeen={offerSinceSeen}
        onRangeChange={onRangeChange}
        range={range}
        reviewId={reviewId}
      />
      {files ? (
        <Text className="shrink-0" numeric size="caption" tone="muted">
          {`${files.length} ${files.length === 1 ? "file" : "files"} · +${added} −${removed}`}
        </Text>
      ) : null}
      <span className="flex-1" />
      <ToggleGroup
        aria-label="Diff layout"
        onValueChange={(pressed) => {
          const split = pressed.includes("split") && !options.split;
          const unified = pressed.includes("unified") && options.split;
          if (split || unified) {
            onOptionsChange({ split });
          }
        }}
        value={[options.split ? "split" : "unified"]}
      >
        <Toggle size="sm" value="unified">
          Unified
        </Toggle>
        <Toggle size="sm" value="split">
          Split
        </Toggle>
      </ToggleGroup>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Diff options"
          iconOnly
          size="sm"
          variant="ghost"
        >
          <Settings2 />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuCheckboxItem
            checked={options.ignoreWhitespace}
            onCheckedChange={(checked) =>
              onOptionsChange({ ignoreWhitespace: checked })
            }
          >
            Hide whitespace changes
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={options.wrap}
            onCheckedChange={(checked) => onOptionsChange({ wrap: checked })}
          >
            Wrap lines
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
