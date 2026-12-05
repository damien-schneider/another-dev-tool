import { Button } from "@ctrl-ui/react/ui/button";
import { Skeleton } from "@ctrl-ui/react/ui/skeleton";
import { Text } from "@ctrl-ui/react/ui/typography";
import { useMemo } from "react";

import { ExplainCanvas } from "./explain-canvas";
import { useAtlas } from "./use-atlas";
import type { WalkthroughMark } from "./walkthrough-spec";
import { parseWalkthrough } from "./walkthrough-spec";

export interface WalkthroughMapProps {
  project: string;
  /** The walkthrough block as the answer wrote it. */
  source: string;
  changes?: ReadonlyMap<string, WalkthroughMark>;
  ghosts?: readonly string[];
  onClose: () => void;
}

/** A walkthrough played on the project's map, once the project's files are read. */
export function WalkthroughMap({
  project,
  source,
  changes,
  ghosts,
  onClose,
}: WalkthroughMapProps) {
  const { state, retry } = useAtlas(project);
  const walkthrough = useMemo(() => parseWalkthrough(source), [source]);

  if (walkthrough === null) {
    return (
      <div className="p-4" role="alert">
        <Text size="caption" tone="muted">
          This walkthrough couldn't be read.
        </Text>
      </div>
    );
  }
  if (state.status === "loading") {
    return (
      <div aria-busy="true" className="flex flex-1 flex-col gap-2 p-4">
        <Skeleton className="w-full flex-1" shape="panel" />
        <Text size="caption" tone="muted">
          Mapping the repository…
        </Text>
      </div>
    );
  }
  if (state.status === "failed") {
    return (
      <div className="flex flex-col items-start gap-3 p-4" role="alert">
        <Text size="caption" tone="muted">
          {`Couldn't map the repository: ${state.message}`}
        </Text>
        {state.retryable ? (
          <Button onClick={retry} size="sm" variant="surface">
            Retry
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <ExplainCanvas
      atlas={state.atlas}
      changes={changes}
      ghosts={ghosts}
      key={source}
      onClose={onClose}
      walkthrough={walkthrough}
    />
  );
}
