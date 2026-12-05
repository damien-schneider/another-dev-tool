import { Button } from "@ctrl-ui/react/ui/button";
import { Text } from "@ctrl-ui/react/ui/typography";
import { Map as MapIcon } from "lucide-react";

import { useExplainSurface } from "../explain-surface";
import type { WalkthroughSpec } from "./walkthrough-spec";

const stopCount = (count: number) =>
  count === 1 ? "1 stop" : `${count} stops`;

/**
 * A walkthrough as it reads in the chat: every stop's claim and sentences in
 * order, which is also the transcript for anyone not using the map, and a
 * button that plays it on the map once the answer is complete.
 */
export function WalkthroughCard({
  spec,
  source,
  streaming,
}: {
  spec: WalkthroughSpec;
  source: string;
  streaming: boolean;
}) {
  const { openWalkthrough } = useExplainSurface();
  const playable = !streaming && spec.stops.length > 0;

  return (
    <div className="flex flex-col gap-3">
      <ol className="flex list-decimal flex-col gap-2 ps-5">
        {spec.stops.map((stop, index) => (
          // Stops have no id, and the same claim may come twice; order is their identity.
          // biome-ignore lint/suspicious/noArrayIndexKey: stops only ever grow at the end
          <li key={index}>
            <Text size="body" weight="medium">
              {stop.headline}
            </Text>
            {stop.say ? (
              <Text size="body" tone="muted">
                {stop.say}
              </Text>
            ) : null}
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-3">
        <Button
          disabled={!playable}
          onClick={() => openWalkthrough(source)}
          size="sm"
          variant="surface"
        >
          <MapIcon aria-hidden="true" />
          Play on map
        </Button>
        <Text size="caption" tone="muted">
          {streaming
            ? `${stopCount(spec.stops.length)} so far…`
            : stopCount(spec.stops.length)}
        </Text>
      </div>
    </div>
  );
}
