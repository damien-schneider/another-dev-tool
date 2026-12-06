import {
  Activity,
  ActivityIcon,
  ActivityRow,
  ActivityTitle,
} from "@ctrl-ui/react/activity";
import { Button } from "@ctrl-ui/react/ui/button";
import { Text } from "@ctrl-ui/react/ui/typography";
import { type ReactNode, useState } from "react";

import type { AgentProposal as AgentProposalData } from "@/lib/agent-ipc-types";
import { saveSuggestion, toIpcError } from "@/lib/ipc";
import { DiffView } from "@/shared/components/diff-view";

export const suggestionName = (path: string) =>
  path.split("/").slice(-2).join("/");

export interface AgentProposalProps {
  label: string;
  children: ReactNode;
  note: string;
  applyLabel: string;
  onApply: () => void;
  onDismiss: () => void;
  error?: string | null;
  pending?: boolean;
}

export function AgentProposal({
  label,
  children,
  note,
  applyLabel,
  onApply,
  onDismiss,
  error = null,
  pending = false,
}: AgentProposalProps) {
  return (
    <section aria-label={label} className="flex flex-col gap-2">
      {children}
      {error === null ? null : (
        <Text as="p" role="alert" size="caption" tone="danger">
          {error}
        </Text>
      )}
      <div className="flex items-center justify-between gap-3">
        <Text as="p" size="caption" tone="muted">
          {note}
        </Text>
        <div className="flex shrink-0 gap-2">
          <Button onClick={onDismiss} size="sm" variant="ghost">
            Dismiss
          </Button>
          <Button
            disabled={pending}
            onClick={onApply}
            size="sm"
            tone="primary"
            variant="solid"
          >
            {applyLabel}
          </Button>
        </div>
      </div>
    </section>
  );
}

const CHANGED_ON_DISK =
  "This changed since the suggestion was made, so it was left as it is. Dismiss it, or ask again.";

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

interface Shown {
  label: string;
  body: ReactNode;
  note: string;
  applyLabel: string;
}

function shownAs(proposal: AgentProposalData): Shown {
  const name = suggestionName(proposal.path);
  const diff = (before: string, after: string) => (
    <DiffView after={after} before={before} maxHeight="16rem" name={name} />
  );
  switch (proposal.kind) {
    case "edit":
      return {
        label: `Suggested edit to ${name}`,
        body: diff(proposal.before, proposal.after),
        note: "Saving writes the file now.",
        applyLabel: "Save to file",
      };
    case "create":
      return {
        label: `Suggested new file ${name}`,
        body: diff("", proposal.after),
        note: "Saving creates the file now.",
        applyLabel: "Create file",
      };
    case "move": {
      const to = proposal.to ?? "";
      const rename = folderOf(to) === folderOf(proposal.path);
      const landing = rename ? to.slice(folderOf(to).length + 1) : to;
      return {
        label: `Suggested ${rename ? "rename" : "move"} of ${name}`,
        body: (
          <Text as="p" size="caption">
            {proposal.path} → {landing}
          </Text>
        ),
        note: rename ? "Saving renames it now." : "Saving moves it now.",
        applyLabel: rename ? "Rename" : "Move",
      };
    }
    case "delete":
      return {
        label: `Suggested delete of ${name}`,
        body:
          proposal.hash === null ? (
            <Text as="p" size="caption">
              {proposal.path}: the whole folder and everything in it.
            </Text>
          ) : (
            diff(proposal.before, "")
          ),
        note: "You can put it back from the Trash.",
        applyLabel: "Move to Trash",
      };
    default:
      return proposal.kind satisfies never;
  }
}

/** Any suggestion besides an edit of the open file: saving acts on the disk now. */
export function FileSuggestion({
  proposal,
  onSaved,
  onDismiss,
}: {
  proposal: AgentProposalData;
  onSaved: () => void;
  onDismiss: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const shown = shownAs(proposal);

  const save = async () => {
    setPending(true);
    setError(null);
    try {
      await saveSuggestion(proposal);
      onSaved();
    } catch (cause) {
      const failed = toIpcError(cause);
      setError(failed.code === "conflict" ? CHANGED_ON_DISK : failed.message);
      setPending(false);
    }
  };

  return (
    <AgentProposal
      applyLabel={shown.applyLabel}
      error={error}
      label={shown.label}
      note={shown.note}
      onApply={save}
      onDismiss={onDismiss}
      pending={pending}
    >
      {shown.body}
    </AgentProposal>
  );
}

/** A proposal that went into the editor, kept so it can be taken back out. */
export interface AppliedChange {
  before: string;
  after: string;
  undone: boolean;
}

export interface AppliedNoticeProps {
  change: AppliedChange;
  documentText: string;
  onUndo: () => void;
  onReapply: () => void;
}

/**
 * Undo only shows while the editor still holds exactly what was applied: once the
 * user types, swapping the document back would throw their own edits away.
 */
export function AppliedNotice({
  change,
  documentText,
  onUndo,
  onReapply,
}: AppliedNoticeProps) {
  const expected = change.undone ? change.before : change.after;
  const untouched = documentText === expected;

  return (
    <div className="flex items-center justify-between gap-2">
      <Activity state="success">
        <ActivityRow>
          <ActivityIcon />
          <ActivityTitle>
            {change.undone ? "Change undone" : "Applied to the editor"}
          </ActivityTitle>
        </ActivityRow>
      </Activity>
      {untouched ? (
        <Button
          onClick={change.undone ? onReapply : onUndo}
          size="sm"
          variant="ghost"
        >
          {change.undone ? "Apply again" : "Undo"}
        </Button>
      ) : null}
    </div>
  );
}
