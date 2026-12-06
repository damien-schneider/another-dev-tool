import { Badge, type BadgeColor } from "@ctrl-ui/react/ui/badge";
import { Heading, Text } from "@ctrl-ui/react/ui/typography";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { ExternalLink, FolderSearch } from "lucide-react";

import { relativeTime } from "@/features/sync/relative-time";
import type { ReviewSnapshot } from "@/lib/review-ipc-types";
import { IconButton } from "@/shared/components/icon-button";

const STATES: Record<string, { label: string; color: BadgeColor }> = {
  OPEN: { label: "Open", color: "green" },
  MERGED: { label: "Merged", color: "purple" },
  CLOSED: { label: "Closed", color: "red" },
};

/** The pull request being reviewed: what it is, where it goes, and how fresh it is. */
export function ReviewHeader({ snapshot }: { snapshot: ReviewSnapshot }) {
  const { pull } = snapshot;
  const state = pull.isDraft
    ? { label: "Draft", color: "neutral" as const }
    : (STATES[pull.state] ?? { label: pull.state, color: "neutral" as const });
  const freshness =
    snapshot.offline && snapshot.checkedAt !== null
      ? `Offline · showing the version from ${relativeTime(snapshot.checkedAt)}`
      : null;

  return (
    <header className="border-border flex shrink-0 items-start gap-3 border-b px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <Badge color={state.color} size="sm">
            {state.label}
          </Badge>
          <Heading className="min-w-0 truncate" level={2} size="body">
            {pull.title}
          </Heading>
          <Text className="shrink-0" size="body" tone="muted">
            {`#${pull.number}`}
          </Text>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <Text className="shrink-0" size="caption" tone="muted">
            {pull.author.login}
          </Text>
          <Text
            className="min-w-0 truncate"
            mono
            size="caption"
            title={`${pull.headRefName} into ${pull.baseRefName}`}
            tone="muted"
          >
            {`${pull.baseRefName} ← ${pull.headRefName}`}
          </Text>
          {freshness ? (
            <Text className="shrink-0" size="caption" tone="warning">
              {freshness}
            </Text>
          ) : null}
        </div>
      </div>
      {snapshot.progress.stage === "ready" ? (
        <IconButton
          label="Reveal in Finder"
          onClick={() => {
            revealItemInDir(snapshot.checkoutDir).catch(() => undefined);
          }}
        >
          <FolderSearch />
        </IconButton>
      ) : null}
      <IconButton
        label="Open on GitHub"
        onClick={() => {
          openUrl(pull.url).catch(() => undefined);
        }}
      >
        <ExternalLink />
      </IconButton>
    </header>
  );
}
