import { Button } from "@ctrl-ui/react/ui/button";
import { Heading, Text } from "@ctrl-ui/react/ui/typography";
import type { Ref } from "react";

import { RenderedBlock } from "../blocks/explain-block";
import type { WalkthroughStop } from "./walkthrough-spec";

export interface StopCardProps {
  ref: Ref<HTMLElement>;
  title: string | null;
  stop: WalkthroughStop | undefined;
  index: number;
  count: number;
  /** False while the camera is still flying: the content waits for it. */
  arrived: boolean;
  /** After the last stop the card folds into a bar and the map is the reader's. */
  exploring: boolean;
  onBack: () => void;
  onNext: () => void;
  onReplay: () => void;
}

/**
 * Below this pane width a card beside the focus leaves it no room, so the
 * card docks along the bottom instead. The `@max-[900px]` classes below
 * must use the same number.
 */
export const NARROW_PANE = 900;

const DOCK =
  "bg-card border-border absolute bottom-4 left-4 z-10 flex w-[min(28rem,calc(100%-2rem))] rounded-lg border shadow-md outline-none @max-[900px]:right-4 @max-[900px]:w-auto";

function ExploreBar({
  ref,
  onReplay,
}: Pick<StopCardProps, "ref" | "onReplay">) {
  return (
    <section
      aria-label="Walkthrough"
      className={`${DOCK} items-center justify-between gap-3 px-4 py-2.5`}
      ref={ref}
      tabIndex={-1}
    >
      <Text size="caption" tone="muted">
        Select any area to zoom in or ask about it.
      </Text>
      <Button onClick={onReplay} size="sm" variant="ghost">
        Replay
      </Button>
    </section>
  );
}

/** The claim for one stop, docked where it never hides what the camera frames. */
export function StopCard(props: StopCardProps) {
  const { ref, title, stop, index, count, arrived, exploring } = props;
  if (exploring) {
    return <ExploreBar onReplay={props.onReplay} ref={ref} />;
  }
  const last = index === count - 1;
  return (
    <section
      aria-label="Walkthrough stop"
      className={`${DOCK} flex-col gap-3 p-4`}
      ref={ref}
      tabIndex={-1}
    >
      <div
        className="flex min-h-0 flex-col gap-1.5 transition-opacity duration-200 data-[arrived=false]:opacity-0 motion-reduce:transition-none"
        data-arrived={arrived}
      >
        {title ? (
          <Text size="caption" tone="muted">
            {title}
          </Text>
        ) : null}
        <Heading
          className="text-pretty"
          level={2}
          size="heading-4"
          weight="semibold"
        >
          {stop?.headline ?? "This walkthrough has no stops yet."}
        </Heading>
        {stop?.say ? <Text className="text-pretty">{stop.say}</Text> : null}
        {stop?.show ? (
          <div className="mt-1.5 max-h-[min(45vh,24rem)] overflow-y-auto @max-[900px]:max-h-[min(25vh,12rem)]">
            <RenderedBlock block={stop.show} />
          </div>
        ) : null}
      </div>
      {count > 0 ? (
        <div className="flex items-center justify-between gap-2">
          <Button
            disabled={index === 0}
            onClick={props.onBack}
            size="sm"
            variant="ghost"
          >
            Back
          </Button>
          <Text numeric size="caption" tone="muted">
            {`${index + 1} of ${count}`}
          </Text>
          <Button onClick={props.onNext} size="sm" variant="solid">
            {last ? "Explore" : "Next"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
