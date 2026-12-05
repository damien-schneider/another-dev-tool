import { Flow, FlowPanel } from "@ctrl-ui/react/ui/flow";
import {
  type EdgeTypes,
  type NodeTypes,
  ReactFlowProvider,
} from "@xyflow/react";
import { useMemo, useRef, useState } from "react";

import type { Atlas } from "@/lib/explain-ipc-types";
import { DiagramEdgePath, DiagramItem } from "../blocks/diagram/diagram-block";
import type { DiagramFlowEdge } from "../blocks/diagram/diagram-layout";
import { layoutAtlas } from "./atlas-layout";
import { AtlasMinimap } from "./atlas-minimap";
import { AtlasTrail } from "./atlas-trail";
import { AtlasRegion } from "./region-node";
import { StopCard } from "./stop-card";
import { type CanvasNode, useAtlasScene } from "./use-atlas-scene";
import { useWalkthroughCamera } from "./use-walkthrough-camera";
import {
  marksInside,
  mergedMarks,
  placeParts,
  stopBounds,
  stopScene,
  trailOf,
} from "./walkthrough-scene";
import {
  resolveTargets,
  type WalkthroughMark,
  type WalkthroughSpec,
  withFolders,
} from "./walkthrough-spec";

const NODE_TYPES: NodeTypes = { region: AtlasRegion, item: DiagramItem };
const EDGE_TYPES: EdgeTypes = { diagram: DiagramEdgePath };
const PRO_OPTIONS = { hideAttribution: true };
const NO_CHANGES: ReadonlyMap<string, WalkthroughMark> = new Map();
const NO_GHOSTS: readonly string[] = [];

export interface ExplainCanvasProps {
  atlas: Atlas;
  walkthrough: WalkthroughSpec;
  /** The app's own change list, by path; it wins over the model's marks. */
  changes?: ReadonlyMap<string, WalkthroughMark>;
  /** Deleted files to draw where they used to be. */
  ghosts?: readonly string[];
}

function knownPaths(atlas: Atlas, ghosts: readonly string[]): Set<string> {
  return withFolders([
    ...atlas.files.map(({ path }) => path),
    ...atlas.collapsed.map(({ dir }) => dir),
    ...ghosts,
  ]);
}

function CanvasScene({
  atlas,
  walkthrough,
  changes = NO_CHANGES,
  ghosts = NO_GHOSTS,
}: ExplainCanvasProps) {
  const layout = useMemo(() => layoutAtlas(atlas, ghosts), [atlas, ghosts]);
  const spec = useMemo(
    () => resolveTargets(walkthrough, knownPaths(atlas, ghosts)),
    [walkthrough, atlas, ghosts]
  );
  const parts = useMemo(() => placeParts(layout, spec), [layout, spec]);
  const [chosen, setChosen] = useState(0);
  const count = spec.stops.length;
  const index = Math.min(chosen, Math.max(0, count - 1));
  const stop = spec.stops[index];

  const scene = useMemo(() => stopScene(spec, stop), [spec, stop]);
  const target = useMemo(
    () => stopBounds(layout, parts, stop),
    [layout, parts, stop]
  );
  const card = useRef<HTMLElement>(null);
  const { arrived } = useWalkthroughCamera({
    stop: index,
    bounds: target,
    card,
  });
  const here = arrived === index;
  const marks = useMemo(
    () => mergedMarks(changes, here ? stop : undefined),
    [changes, here, stop]
  );
  const marked = useMemo(() => marksInside(marks), [marks]);
  const { nodes, edges, onMoveEnd } = useAtlasScene({
    layout,
    parts,
    scene,
    target,
    marks,
    marked,
  });
  const trail = useMemo(() => trailOf(spec, stop), [spec, stop]);

  return (
    <div className="@container relative size-full" data-slot="explain-canvas">
      <Flow<CanvasNode, DiagramFlowEdge>
        aria-label="Map of the repository"
        edges={edges}
        edgesFocusable={false}
        edgeTypes={EDGE_TYPES}
        elementsSelectable={false}
        maxZoom={2}
        minZoom={0.02}
        nodes={nodes}
        nodesConnectable={false}
        nodesDraggable={false}
        nodesFocusable={false}
        nodeTypes={NODE_TYPES}
        onMoveEnd={onMoveEnd}
        proOptions={PRO_OPTIONS}
        zoomOnDoubleClick={false}
      >
        <FlowPanel position="top-left">
          <AtlasTrail trail={trail} />
        </FlowPanel>
        <FlowPanel position="bottom-right">
          <AtlasMinimap focus={target} layout={layout} />
        </FlowPanel>
      </Flow>
      <StopCard
        arrived={here}
        count={count}
        index={index}
        onBack={() => setChosen(Math.max(0, index - 1))}
        onNext={() => setChosen(Math.min(count - 1, index + 1))}
        ref={card}
        stop={stop}
        title={spec.headline}
      />
    </div>
  );
}

/**
 * A walkthrough played on a stable map of the repository. Everything comes
 * in through props, so it renders the same in the app and on a test page.
 */
export function ExplainCanvas(props: ExplainCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasScene {...props} />
    </ReactFlowProvider>
  );
}
