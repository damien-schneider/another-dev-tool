import type { CodeRef } from "../source/code-ref";
import { flag, records, ref, text } from "./json-fields";

export interface SequenceActorSpec {
  id: string;
  label: string;
  ref: CodeRef | null;
}

export interface SequenceMessageSpec {
  from: string;
  to: string;
  label: string;
  value: string | null;
  ref: CodeRef | null;
  reply: boolean;
}

export interface SequenceSpec {
  title: string | null;
  actors: SequenceActorSpec[];
  messages: SequenceMessageSpec[];
}

const MAX_ACTORS = 5;

function sequenceActors(input: object): SequenceActorSpec[] {
  const actors: SequenceActorSpec[] = [];
  for (const entry of records(input, "actors")) {
    const id = text(entry, "id");
    if (id !== null && !actors.some((actor) => actor.id === id)) {
      actors.push({
        id,
        label: text(entry, "label") ?? id,
        ref: ref(entry, "ref"),
      });
    }
  }
  return actors.slice(0, MAX_ACTORS);
}

export function parseSequence(input: object): SequenceSpec | null {
  const actors = sequenceActors(input);
  const known = new Set(actors.map(({ id }) => id));
  const messages: SequenceMessageSpec[] = [];
  for (const entry of records(input, "messages")) {
    const from = text(entry, "from");
    const to = text(entry, "to");
    const label = text(entry, "label");
    if (from === null || to === null || label === null) {
      continue;
    }
    if (known.has(from) && known.has(to)) {
      messages.push({
        from,
        to,
        label,
        value: text(entry, "value"),
        ref: ref(entry, "ref"),
        reply: flag(entry, "reply"),
      });
    }
  }
  if (actors.length < 2 || messages.length === 0) {
    return null;
  }
  return { title: text(input, "title"), actors, messages };
}
