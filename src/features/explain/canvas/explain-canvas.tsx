import { Flow, FlowPanel } from "@ctrl-ui/react/ui/flow";
import {
  type EdgeTypes,
  type NodeTypes,
  ReactFlowProvider,
  useViewportStore,
} from "@xyflow/react";
import {
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { Atlas } from "@/lib/explain-ipc-types";
import { DiagramEdgePath } from "../blocks/diagram/diagram-block";
import type { DiagramFlowEdge } from "../blocks/diagram/diagram-layout";
import { ExplainSurfaceContext, useExplainSurface } from "../explain-surface";
import type { CodeRef } from "../source/code-ref";
import { boundsOf, layoutAtlas } from "./atlas-layout";
import { AtlasMinimap } from "./atlas-minimap";
import { AtlasTrail } from "./atlas-trail";
import { canvasKey } from "./canvas-keys";
import { CodePeek } from "./code-peek";
import { AtlasPart } from "./part-node";
import { AtlasRegion } from "./region-node";
import { RegionToolbar } from "./region-toolbar";
import { SpotLabels } from "./spot-labels";
import { NARROW_PANE, StopCard } from "./stop-card";
import { type CanvasNode, regionId, useAtlasScene } from "./use-atlas-scene";
import { useWalkthroughCamera } from "./use-walkthrough-camera";
import { useWalkthroughPlayer } from "./use-walkthrough-player";
import {
  exploreScene,
  marksInside,
  mergedMarks,
  type PlacedPart,
  pathTrail,
  stopBounds,
  stopParts,
  stopScene,
  trailOf,
} from "./walkthrough-scene";
import {
  resolveTargets,
  type WalkthroughMark,
  type WalkthroughSpec,
  withFolders,
} from "./walkthrough-spec";

const NODE_TYPES: NodeTypes = { region: AtlasRegion, part: AtlasPart };
const EDGE_TYPES: EdgeTypes = { diagram: DiagramEdgePath };
const PRO_OPTIONS = { hideAttribution: true };
const NO_CHANGES: ReadonlyMap<string, WalkthroughMark> = new Map();
const NO_GHOSTS: readonly string[] = [];
const NO_PARTS: ReadonlyMap<string, PlacedPart> = new Map();

export interface ExplainCanvasProps {
  atlas: Atlas;
  walkthrough: WalkthroughSpec;
  /** The app's own change list, by path; it wins over the model's marks. */
  changes?: ReadonlyMap<string, WalkthroughMark>;
  /** Deleted files to draw where they used to be. */
  ghosts?: readonly string[];
  /** Esc with nothing else open: the view closes the canvas. */
  onClose?: () => void;
}

function knownPaths(atlas: Atlas, ghosts: readonly string[]): Set<string> {
  return withFolders([
    ...atlas.files.map(({ path }) => path),
    ...atlas.collapsed.map(({ dir }) => dir),
    ...ghosts,
  ]);
}

function withSelection(
  nodes: CanvasNode[],
  selected: string | null
): CanvasNode[] {
  if (selected === null) {
    return nodes;
  }
  const id = regionId(selected);
  return nodes.map((node) =>
    node.id === id ? { ...node, selected: true } : node
  );
}

/** What a screen reader hears as the reader moves through the walkthrough. */
function announcement(
  exploring: boolean,
  index: number,
  count: number,
  headline: string | undefined
): string {
  if (exploring) {
    return "Walkthrough finished. The map is yours to explore.";
  }
  return headline === undefined
    ? ""
    : `Stop ${index + 1} of ${count}: ${headline}`;
}

function CanvasScene({
  atlas,
  walkthrough,
  changes = NO_CHANGES,
  ghosts = NO_GHOSTS,
  onClose,
}: ExplainCanvasProps) {
  const layout = useMemo(() => layoutAtlas(atlas, ghosts), [atlas, ghosts]);
  const spec = useMemo(
    () => resolveTargets(walkthrough, knownPaths(atlas, ghosts)),
    [walkthrough, atlas, ghosts]
  );
  const count = spec.stops.length;
  const player = useWalkthroughPlayer(count);
  const { index, exploring } = player;
  const stop = spec.stops[index];

  const scene = useMemo(() => stopScene(spec, stop), [spec, stop]);
  const paneWidth = useViewportStore((state) => state.width);
  const paneHeight = useViewportStore((state) => state.height);
  // The card docks along the bottom of a narrow pane, so the minimap moves up out of its way.
  const narrow = paneWidth > 0 && paneWidth < NARROW_PANE;
  const parts = useMemo(
    () =>
      stopParts(layout, spec, stop, scene.parts, {
        width: paneWidth,
        height: paneHeight,
      }),
    [layout, spec, stop, scene.parts, paneWidth, paneHeight]
  );
  const target = useMemo(
    () => stopBounds(layout, parts, stop),
    [layout, parts, stop]
  );
  const pane = useRef<HTMLElement>(null);
  const card = useRef<HTMLElement>(null);
  const trailRef = useRef<HTMLDivElement>(null);
  const minimap = useRef<SVGSVGElement>(null);
  const widgets = useMemo(() => [card, trailRef, minimap], []);
  const { arrived, frame } = useWalkthroughCamera({
    stop: index,
    bounds: target,
    pane,
    widgets,
    follow: !exploring,
  });
  const here = arrived === index;
  const marks = useMemo(
    () => mergedMarks(changes, here ? stop : undefined),
    [changes, here, stop]
  );
  const marked = useMemo(() => marksInside(marks), [marks]);
  const drawn = useMemo(
    () => (exploring ? exploreScene(scene) : scene),
    [exploring, scene]
  );
  const { nodes, edges, onMoveEnd } = useAtlasScene({
    layout,
    parts: exploring ? NO_PARTS : parts,
    scene: drawn,
    target,
    marks,
    marked,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const trail = useMemo(
    () => (exploring ? pathTrail(selected ?? "") : trailOf(spec, stop)),
    [exploring, selected, spec, stop]
  );
  const shown = useMemo(
    () => withSelection(nodes, selected),
    [nodes, selected]
  );
  const [peek, setPeek] = useState<CodeRef | null>(null);
  const surface = useExplainSurface();
  const inCanvas = useMemo(() => ({ ...surface, openRef: setPeek }), [surface]);

  useEffect(() => {
    if (card.current instanceof HTMLElement) {
      card.current.focus();
    }
  }, []);

  useEffect(() => {
    // A control focused in the card can leave with its stop, dropping focus
    // to the page, where the canvas keys no longer reach.
    if (document.activeElement === document.body) {
      card.current?.focus();
    }
  }, [index, exploring]);

  const onKeyDown = (event: KeyboardEvent) => {
    const key = canvasKey(event);
    if (key === null || (peek !== null && key !== "close")) {
      return;
    }
    event.preventDefault();
    if (key === "next") {
      player.next();
    } else if (key === "back") {
      player.back();
    } else if (key === "frame") {
      frame(layout.root);
    } else if (peek !== null) {
      setPeek(null);
    } else if (selected === null) {
      onClose?.();
    } else {
      setSelected(null);
    }
  };

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: keys bubble up from the card, the map and the peek inside; the section is never a target itself
    <section
      aria-keyshortcuts="ArrowLeft ArrowRight F Escape"
      aria-label="Walkthrough on the map"
      className="@container relative size-full"
      data-slot="explain-canvas"
      onKeyDown={onKeyDown}
      ref={pane}
    >
      <ExplainSurfaceContext value={inCanvas}>
        <Flow<CanvasNode, DiagramFlowEdge>
          aria-label="Map of the repository"
          edges={edges}
          edgesFocusable={false}
          edgeTypes={EDGE_TYPES}
          elementsSelectable={false}
          maxZoom={2}
          minZoom={0.02}
          nodes={shown}
          nodesConnectable={false}
          nodesDraggable={false}
          nodesFocusable={false}
          nodeTypes={NODE_TYPES}
          onMoveEnd={onMoveEnd}
          onNodeClick={(_, node) =>
            setSelected(node.type === "region" ? node.data.box.path : null)
          }
          onPaneClick={() => setSelected(null)}
          proOptions={PRO_OPTIONS}
          zoomOnDoubleClick={false}
        >
          <SpotLabels layout={layout} spots={drawn.spots} />
          <FlowPanel position="top-left">
            <AtlasTrail ref={trailRef} trail={trail} />
          </FlowPanel>
          <FlowPanel position={narrow ? "top-right" : "bottom-right"}>
            <AtlasMinimap focus={target} layout={layout} ref={minimap} />
          </FlowPanel>
          {selected === null ? null : (
            <RegionToolbar
              onZoom={() => frame(boundsOf(layout, [selected]))}
              path={selected}
            />
          )}
        </Flow>
        <StopCard
          arrived={here}
          count={count}
          exploring={exploring}
          index={index}
          onBack={player.back}
          onNext={player.next}
          onReplay={player.replay}
          ref={card}
          stop={stop}
          title={spec.headline}
        />
        <p aria-live="polite" className="sr-only" role="status">
          {announcement(exploring, index, count, stop?.headline)}
        </p>
        <CodePeek
          codeRef={peek}
          onClose={() => setPeek(null)}
          project={surface.project}
        />
      </ExplainSurfaceContext>
    </section>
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
