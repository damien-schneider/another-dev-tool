import { cn } from "@ctrl-ui/react/lib/cn";
import { Text } from "@ctrl-ui/react/ui/typography";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CSSProperties } from "react";

import { CodeRefLink } from "../source/code-ref-link";
import { keyedByContent } from "./block-specs";
import type { SequenceMessageSpec, SequenceSpec } from "./sequence-spec";

function columns(count: number): CSSProperties {
  return { gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` };
}

/** Spans the actors' columns, then insets half a column on each side so the arrow runs lifeline to lifeline. */
function between(from: number, to: number): CSSProperties {
  const low = Math.min(from, to);
  const span = Math.abs(to - from) + 1;
  return {
    gridColumn: `${low + 1} / span ${span}`,
    marginInline: from === to ? undefined : `calc(100% / ${2 * span})`,
  };
}

function Arrow({ rightward, reply }: { rightward: boolean; reply: boolean }) {
  const Head = rightward ? ChevronRight : ChevronLeft;
  return (
    <div
      aria-hidden="true"
      className={cn(
        "text-muted-foreground flex items-center",
        !rightward && "flex-row-reverse"
      )}
    >
      <span
        className={cn(
          "border-muted-foreground h-0 flex-1 border-t",
          reply && "border-dashed"
        )}
      />
      <Head
        className={cn("size-3.5 shrink-0", rightward ? "-ml-2" : "-mr-2")}
      />
    </div>
  );
}

function MessageText({
  message,
  number,
}: {
  message: SequenceMessageSpec;
  number: number;
}) {
  return (
    <div className="flex flex-col items-center gap-0.5 px-1 text-center">
      <Text size="caption">
        <Text as="span" size="caption" tone="muted">
          {`${number}. `}
        </Text>
        {message.label}
      </Text>
      {message.value ? (
        <Text mono size="caption" tone="muted">
          {message.value}
        </Text>
      ) : null}
      {message.ref ? (
        <CodeRefLink className="text-xs" codeRef={message.ref} />
      ) : null}
    </div>
  );
}

export function SequenceBlock({ spec }: { spec: SequenceSpec }) {
  const count = spec.actors.length;
  const position = new Map(spec.actors.map(({ id }, index) => [id, index]));
  const names = new Map(spec.actors.map(({ id, label }) => [id, label]));

  return (
    <div className="flex flex-col gap-1">
      <ul
        aria-label="Participants"
        className="grid gap-2"
        style={columns(count)}
      >
        {spec.actors.map((actor) => (
          <li
            className="border-border flex flex-col items-center gap-1 rounded-md border px-2 py-1.5 text-center"
            key={actor.id}
          >
            <Text size="caption" weight="medium">
              {actor.ref ? (
                <CodeRefLink className="font-sans" codeRef={actor.ref}>
                  {actor.label}
                </CodeRefLink>
              ) : (
                actor.label
              )}
            </Text>
          </li>
        ))}
      </ul>
      <div className="relative">
        <div
          aria-hidden="true"
          className="absolute inset-0 grid gap-2"
          style={columns(count)}
        >
          {spec.actors.map(({ id }) => (
            <span className="bg-border mx-auto w-px" key={id} />
          ))}
        </div>
        <ol
          aria-label="Messages, in order"
          className="relative flex flex-col gap-3 py-3"
        >
          {keyedByContent(
            spec.messages,
            (message) => `${message.from}:${message.to}:${message.label}`
          ).map(({ key, item: message }, index) => {
            const from = position.get(message.from) ?? 0;
            const to = position.get(message.to) ?? 0;
            return (
              <li className="grid gap-2" key={key} style={columns(count)}>
                <div
                  className="flex min-w-0 flex-col gap-1"
                  style={between(from, to)}
                >
                  <span className="sr-only">
                    {`From ${names.get(message.from)} to ${names.get(message.to)}${message.reply ? ", reply" : ""}: `}
                  </span>
                  <div
                    className={cn(
                      from === to &&
                        "bg-background border-border rounded-md border py-1"
                    )}
                  >
                    <MessageText message={message} number={index + 1} />
                  </div>
                  {from === to ? null : (
                    <Arrow reply={message.reply} rightward={to > from} />
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
