import { Button } from "@ctrl-ui/react/ui/button";
import { Kbd } from "@ctrl-ui/react/ui/kbd";
import { ExternalLink, MessageSquare, X } from "lucide-react";

import type { ReviewThread } from "@/lib/review-ipc-types";
import { IconButton } from "@/shared/components/icon-button";

/** What sits under a diff line: the selection's actions, or questions already asked there. */
export type DiffNote =
  | { kind: "selection" }
  | { kind: "threads"; threads: ReviewThread[] };

const QUICK_ASKS = [
  { label: "Explain", prompt: "Explain these lines." },
  {
    label: "Why this change?",
    prompt: "Why was this changed? Compare it with what was there before.",
  },
  {
    label: "What could break?",
    prompt:
      "What could break because of this change? Point to the callers or cases at risk.",
  },
  {
    label: "Who calls this?",
    prompt: "Who calls this code, and does this change affect them?",
  },
] as const;

const NOTE_CLASS =
  "border-border bg-background flex flex-wrap items-center gap-1 border-y px-3 py-1.5 font-sans";

export function SelectionBar({
  locked,
  onAsk,
  onCompose,
  onOpenGithub,
  onClear,
}: {
  /** Asking waits for the code to be ready, or for the current answer. */
  locked: boolean;
  onAsk: (prompt: string) => void;
  onCompose: () => void;
  onOpenGithub: () => void;
  onClear: () => void;
}) {
  return (
    <div
      aria-label="Ask about the selected lines"
      className={NOTE_CLASS}
      role="toolbar"
    >
      {QUICK_ASKS.map((ask) => (
        <Button
          disabled={locked}
          key={ask.label}
          onClick={() => onAsk(ask.prompt)}
          size="sm"
          variant="ghost"
        >
          {ask.label}
        </Button>
      ))}
      <Button disabled={locked} onClick={onCompose} size="sm" variant="ghost">
        Ask…
        <Kbd>A</Kbd>
      </Button>
      <span className="flex-1" />
      <IconButton label="Open on GitHub" onClick={onOpenGithub}>
        <ExternalLink />
      </IconButton>
      <IconButton label="Clear selection" onClick={onClear} shortcut="Esc">
        <X />
      </IconButton>
    </div>
  );
}

export function ThreadNote({
  threads,
  onOpen,
}: {
  threads: readonly ReviewThread[];
  onOpen: (conversationId: string) => void;
}) {
  return (
    <div className={NOTE_CLASS}>
      {threads.map((thread) => (
        <Button
          className="max-w-full"
          key={thread.messageId}
          onClick={() => onOpen(thread.conversationId)}
          size="sm"
          title={thread.question}
          variant="ghost"
        >
          <MessageSquare />
          <span className="truncate">{thread.question}</span>
        </Button>
      ))}
    </div>
  );
}
