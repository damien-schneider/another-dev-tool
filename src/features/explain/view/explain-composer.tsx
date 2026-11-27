import {
  ChatComposer,
  ChatComposerHeader,
  ChatComposerShell,
  ChatComposerSubmit,
  ChatComposerTextarea,
  ChatComposerToolbar,
  ChatComposerTools,
  useHoldChatComposerOpen,
} from "@ctrl-ui/react/chat-composer";
import { Badge } from "@ctrl-ui/react/ui/badge";
import { Kbd } from "@ctrl-ui/react/ui/kbd";
import { ArrowUp, GitPullRequest } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { AgentSettingsPicker } from "@/features/agent/agent-settings";
import type { AgentRunSettings } from "@/lib/agent-ipc-types";
import type { ExplainLevel } from "@/lib/explain-ipc-types";
import type { PrKey } from "@/lib/review-ipc-types";

import { findPrLink, parsePrLink, prLabel } from "../review/pr-link";
import { DetailSlider } from "./detail-level";

function HoldOpen({ held }: { held: boolean }) {
  useHoldChatComposerOpen(held);
  return null;
}

function PrLinkChip({
  link,
  onOpenReview,
}: {
  link: { key: PrKey; whole: boolean };
  onOpenReview: (key: PrKey) => void;
}) {
  return link.whole ? (
    <Badge variant="outline">
      <GitPullRequest aria-hidden="true" />
      {`Review ${prLabel(link.key)}`}
      <Kbd>↵</Kbd>
    </Badge>
  ) : (
    <Badge
      render={<button onClick={() => onOpenReview(link.key)} type="button" />}
      variant="ghost"
    >
      <GitPullRequest aria-hidden="true" />
      {`Open ${prLabel(link.key)} as review`}
    </Badge>
  );
}

function linkIn(value: string) {
  const whole = parsePrLink(value);
  if (whole) {
    return { key: whole, whole: true };
  }
  const inside = findPrLink(value);
  return inside ? { key: inside, whole: false } : null;
}

export function ExplainComposer({
  value,
  onValueChange,
  onSend,
  onStop,
  onOpenReview,
  running,
  level,
  onLevelChange,
  settings,
  onSettingsChange,
  attached,
  locked,
  label = "Ask about this project",
  textareaRef,
}: {
  value: string;
  onValueChange: (value: string) => void;
  onSend: (text: string) => Promise<void>;
  onStop: () => void;
  onOpenReview: (key: PrKey) => void;
  running: boolean;
  level: ExplainLevel;
  onLevelChange: (level: ExplainLevel) => void;
  settings: AgentRunSettings;
  onSettingsChange: (settings: AgentRunSettings) => void;
  /** Chips for what the question is about, such as selected lines. */
  attached?: ReactNode;
  /** Why nothing can be asked yet; the composer stays shut while set. */
  locked?: string | null;
  label?: string;
  textareaRef?: Ref<HTMLTextAreaElement>;
}) {
  const link = linkIn(value);
  return (
    <ChatComposer
      density="compact"
      disabled={Boolean(locked)}
      layout="stacked"
      onSubmit={async ({ value: asked, clear }) => {
        const review = parsePrLink(asked);
        clear();
        if (review) {
          onOpenReview(review);
          return;
        }
        await onSend(asked);
      }}
      onValueChange={onValueChange}
      state={running ? "submitting" : "idle"}
      value={value}
    >
      <HoldOpen held={Boolean(attached)} />
      <ChatComposerShell>
        {attached || link ? (
          <ChatComposerHeader className="flex-wrap gap-1">
            {attached}
            {link ? (
              <PrLinkChip link={link} onOpenReview={onOpenReview} />
            ) : null}
          </ChatComposerHeader>
        ) : null}
        <ChatComposerTextarea
          aria-label={label}
          placeholder={
            locked ??
            "Ask how something works, where it lives, or why… or paste a pull request link"
          }
          ref={textareaRef}
        />
        <ChatComposerToolbar>
          <ChatComposerTools>
            <DetailSlider level={level} onLevelChange={onLevelChange} />
          </ChatComposerTools>
          <AgentSettingsPicker
            onSettingsChange={onSettingsChange}
            settings={settings}
          />
          <ChatComposerSubmit
            aria-label="Explain"
            iconOnly
            onStop={onStop}
            size="sm"
            stopLabel="Stop"
          >
            <ArrowUp />
          </ChatComposerSubmit>
        </ChatComposerToolbar>
      </ChatComposerShell>
    </ChatComposer>
  );
}
