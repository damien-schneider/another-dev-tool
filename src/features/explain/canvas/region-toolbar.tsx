import { Button } from "@ctrl-ui/react/ui/button";
import { NodeToolbar, Position } from "@xyflow/react";

import { useExplainSurface } from "../explain-surface";
import { regionId } from "./use-atlas-scene";

/** What the reader can do with the area they selected on the map. */
export function RegionToolbar({
  path,
  onZoom,
}: {
  path: string;
  onZoom: () => void;
}) {
  const { ask } = useExplainSurface();
  const name = path === "" ? "the repository" : path;
  return (
    <NodeToolbar isVisible nodeId={regionId(path)} position={Position.Top}>
      <div
        aria-label={`Actions for ${name}`}
        className="bg-card border-border flex gap-1 rounded-md border p-1 shadow-sm"
        role="toolbar"
      >
        <Button onClick={onZoom} size="sm" variant="ghost">
          Zoom in
        </Button>
        <Button
          disabled={ask === null}
          onClick={() => ask?.(`Explain ${name}`)}
          size="sm"
          variant="ghost"
        >
          Explain this
        </Button>
      </div>
    </NodeToolbar>
  );
}
