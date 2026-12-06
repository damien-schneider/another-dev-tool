import { ActionBarItem } from "@ctrl-ui/react/action-bar";
import { ChatThread, ChatThreadScrollButton } from "@ctrl-ui/react/chat-layout";
import { ChevronsDown, ChevronsUp } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { AgentTranscript } from "@/features/agent/agent-transcript";
import type { AgentRunSettings } from "@/lib/agent-ipc-types";
import type { ExplainLevel } from "@/lib/explain-ipc-types";
import type { PrKey } from "@/lib/review-ipc-types";

import { EXPLAIN_MARKDOWN } from "../explain-markdown";
import type { UseExplainSession } from "../use-explain-session";
import { shiftLevel } from "./detail-level";
import { ExplainComposer } from "./explain-composer";

const RESHAPE = {
  shorter: { by: -1, prompt: "Again, but shorter." },
  deeper: { by: 1, prompt: "Go deeper on that." },
} as const;

/** What a review adds to the conversation beside its diff. */
export interface ThreadExtras {
  intro: ReactNode;
  /** Sends the composer's text; a review adds the selected lines. */
  onSend: (text: string) => Promise<void>;
  attached?: ReactNode;
  locked?: string | null;
  label?: string;
  textareaRef?: Ref<HTMLTextAreaElement>;
  answerActions?: ReactNode;
}

export interface ExplainThreadProps extends ThreadExtras {
  session: UseExplainSession;
  level: ExplainLevel;
  onLevelChange: (level: ExplainLevel) => void;
  settings: AgentRunSettings;
  onSettingsChange: (settings: AgentRunSettings) => void;
  draft: string;
  onDraftChange: (draft: string) => void;
  /** Asks at a level, for Shorter and Deeper. */
  ask: (text: string, level: ExplainLevel) => Promise<void>;
  onOpenReview: (key: PrKey) => void;
}

export function ExplainThread({
  session,
  level,
  onLevelChange,
  settings,
  onSettingsChange,
  draft,
  onDraftChange,
  ask,
  onOpenReview,
  intro,
  onSend,
  attached,
  locked,
  label,
  textareaRef,
  answerActions,
}: ExplainThreadProps) {
  const reshape = (way: keyof typeof RESHAPE) => {
    const next = shiftLevel(level, RESHAPE[way].by);
    if (next) {
      onLevelChange(next);
      ask(RESHAPE[way].prompt, next);
    }
  };
  const untouched =
    session.messages.length === 0 && !session.running && session.error === null;

  return (
    <ChatThread
      aria-label="Explanation"
      composer={
        <>
          <ChatThreadScrollButton busy={session.running} />
          <ExplainComposer
            attached={attached}
            label={label}
            level={level}
            locked={locked}
            onLevelChange={onLevelChange}
            onOpenReview={onOpenReview}
            onSend={onSend}
            onSettingsChange={onSettingsChange}
            onStop={async () => {
              await session.cancel();
            }}
            onValueChange={onDraftChange}
            running={session.running}
            settings={settings}
            textareaRef={textareaRef}
            value={draft}
          />
        </>
      }
    >
      {untouched ? intro : null}
      <AgentTranscript
        answerActions={
          <>
            <ActionBarItem
              disabled={shiftLevel(level, -1) === null}
              icon={<ChevronsDown />}
              onClick={() => reshape("shorter")}
            >
              Shorter
            </ActionBarItem>
            <ActionBarItem
              disabled={shiftLevel(level, 1) === null}
              icon={<ChevronsUp />}
              onClick={() => reshape("deeper")}
            >
              Deeper
            </ActionBarItem>
            {answerActions}
          </>
        }
        error={session.error}
        markdown={EXPLAIN_MARKDOWN}
        messages={session.messages}
        onRetry={session.retry}
        running={session.running}
      />
    </ChatThread>
  );
}
