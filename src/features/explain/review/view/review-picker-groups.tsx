import { CommandGroup, CommandItem } from "@ctrl-ui/react/ui/command";
import { Text } from "@ctrl-ui/react/ui/typography";
import { GitPullRequest, GitPullRequestDraft } from "lucide-react";

import { PickerNote } from "@/features/destinations/destination-rows";
import type { GithubStatus, PrKey, ReviewInbox } from "@/lib/review-ipc-types";

import { prLabel, samePr } from "../pr-link";

interface Row {
  key: PrKey;
  title: string;
  detail: string;
  draft: boolean;
}

const GITHUB_NOTES: Record<GithubStatus, string | null> = {
  ok: null,
  offline: null,
  failed: "GitHub didn't answer, so your pull requests aren't listed.",
  missing:
    "Install the GitHub CLI (gh) to list the pull requests waiting for you.",
  signedOut:
    "Run “gh auth login” in a terminal to list the pull requests waiting for you.",
};

export const rowValue = (key: PrKey) => `pr:${prLabel(key)}`;

function PullRow({
  row,
  current,
  onOpen,
}: {
  row: Row;
  current: boolean;
  onOpen: (key: PrKey) => void;
}) {
  const Icon = row.draft ? GitPullRequestDraft : GitPullRequest;
  return (
    <CommandItem onSelect={() => onOpen(row.key)} value={rowValue(row.key)}>
      <Icon
        aria-hidden="true"
        className="text-muted-foreground size-4 shrink-0"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{row.title}</span>
        <Text className="truncate" size="caption" tone="muted">
          {row.detail}
        </Text>
      </span>
      {current ? (
        <Text size="caption" tone="muted">
          Current
        </Text>
      ) : null}
    </CommandItem>
  );
}

/** Pull requests in the Explain picker: a pasted link first, then the inbox. */
export function ReviewPickerGroups({
  inbox,
  link,
  words,
  current,
  onOpen,
}: {
  inbox: ReviewInbox | null;
  link: PrKey | null;
  words: readonly string[];
  current: PrKey | null;
  onOpen: (key: PrKey) => void;
}) {
  if (link) {
    return (
      <CommandGroup heading="Pull request">
        <PullRow
          current={current !== null && samePr(current, link)}
          onOpen={onOpen}
          row={{
            key: link,
            title: `Review ${prLabel(link)}`,
            detail: "Read the changes and ask about them",
            draft: false,
          }}
        />
      </CommandGroup>
    );
  }
  if (inbox === null) {
    return null;
  }
  const seen: PrKey[] = [];
  const fresh = (rows: Row[]) =>
    rows.filter((row) => {
      const haystack = `${row.title} ${prLabel(row.key)}`.toLowerCase();
      if (
        seen.some((key) => samePr(key, row.key)) ||
        !words.every((word) => haystack.includes(word))
      ) {
        return false;
      }
      seen.push(row.key);
      return true;
    });
  const fromInbox = (pull: ReviewInbox["waiting"][number]): Row => ({
    key: pull.key,
    title: pull.title,
    detail: `${prLabel(pull.key)} · ${pull.author}`,
    draft: pull.isDraft,
  });
  const groups = [
    {
      heading: "Waiting for your review",
      rows: fresh(inbox.waiting.map(fromInbox)),
    },
    {
      heading: "Your open pull requests",
      rows: fresh(inbox.mine.map(fromInbox)),
    },
    {
      heading: "Recent reviews",
      rows: fresh(
        inbox.recent.map((review) => ({
          key: review.key,
          title: review.pull.title,
          detail: `${prLabel(review.key)} · ${review.pull.author.login}`,
          draft: review.pull.isDraft,
        }))
      ),
    },
  ].filter((group) => group.rows.length > 0);
  const note = GITHUB_NOTES[inbox.github];

  return (
    <>
      {groups.map((group) => (
        <CommandGroup heading={group.heading} key={group.heading}>
          {group.rows.map((row) => (
            <PullRow
              current={current !== null && samePr(current, row.key)}
              key={rowValue(row.key)}
              onOpen={onOpen}
              row={row}
            />
          ))}
        </CommandGroup>
      ))}
      {note && words.length === 0 ? <PickerNote>{note}</PickerNote> : null}
    </>
  );
}
