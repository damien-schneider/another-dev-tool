import type {
  AgentAnswerMeta,
  AgentPart,
  AgentStoredMessage,
} from "@/lib/agent-ipc-types";

import type { AgentImage } from "./agent-images";

/** What a question pointed at, such as selected lines, shown under it. */
export interface QuestionReference {
  key: string;
  label: string;
  title: string;
}

export type AgentMessage =
  | {
      key: string;
      role: "you";
      text: string;
      images: AgentImage[];
      references?: QuestionReference[];
    }
  | {
      key: string;
      role: "agent";
      parts: AgentPart[];
      meta: AgentAnswerMeta | null;
    };

export function fromHistory(stored: AgentStoredMessage[]): AgentMessage[] {
  return stored.map((message) =>
    message.role === "you"
      ? {
          key: `stored-${message.id}`,
          role: "you",
          text: message.text,
          images: message.images.map((image, index) => ({
            ...image,
            id: `${message.id}-${index}`,
          })),
        }
      : {
          key: `stored-${message.id}`,
          role: "agent",
          parts:
            message.parts.length > 0
              ? message.parts
              : [{ kind: "text", text: message.text }],
          meta: message.meta,
        }
  );
}
