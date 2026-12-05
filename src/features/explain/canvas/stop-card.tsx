import { Button } from "@ctrl-ui/react/ui/button";
import { Heading, Text } from "@ctrl-ui/react/ui/typography";
import type { Ref } from "react";

import type { WalkthroughStop } from "./walkthrough-spec";

export interface StopCardProps {
  ref: Ref<HTMLElement>;
  title: string | null;
  stop: WalkthroughStop | undefined;
  index: number;
  count: number;
  /** False while the camera is still flying: the content waits for it. */
  arrived: boolean;
  onBack: () => void;
  onNext: () => void;
}

/** The claim for one stop, docked where it never hides what the camera frames. */
export function StopCard({
  ref,
  title,
  stop,
  index,
  count,
  arrived,
  onBack,
  onNext,
}: StopCardProps) {
  return (
    <section
      aria-label="Walkthrough stop"
      className="bg-card border-border absolute bottom-4 left-4 z-10 flex w-[min(28rem,calc(100%-2rem))] flex-col gap-3 rounded-lg border p-4 shadow-md @max-[720px]:right-4 @max-[720px]:w-auto"
      ref={ref}
    >
      <div
        className="flex flex-col gap-1.5 transition-opacity duration-200 data-[arrived=false]:opacity-0 motion-reduce:transition-none"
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
      </div>
      {count > 0 ? (
        <div className="flex items-center justify-between gap-2">
          <Button
            disabled={index === 0}
            onClick={onBack}
            size="sm"
            variant="ghost"
          >
            Back
          </Button>
          <Text numeric size="caption" tone="muted">
            {`${index + 1} of ${count}`}
          </Text>
          <Button
            disabled={index === count - 1}
            onClick={onNext}
            size="sm"
            variant="solid"
          >
            Next
          </Button>
        </div>
      ) : null}
    </section>
  );
}
