import {
  MarkerType,
  Position,
  useViewportStore,
  type Viewport,
} from "@xyflow/react";
import { useCallback, useMemo, useState } from "react";

import type { DiagramFlowEdge } from "../blocks/diagram/diagram-layout";
import type { AtlasLayout, Rect } from "./atlas-layout";
import { type VisibleRegion, visibleRegions, zoomBucket } from "./atlas-view";
import type { PartNode } from "./part-node";
import type { RegionNode } from "./region-node";
import type { PlacedPart, StopScene } from "./walkthrough-scene";
import type { WalkthroughMark } from "./walkthrough-spec";

/** Parts and edges draw above every region, whatever its depth. */
const EDGE_LAYER = 2000;
const PART_LAYER = 3000;

export type CanvasNode = RegionNode | PartNode;

export const regionId = (path: string) => `atlas:${path}`;
export const partId = (id: string) => `part:${id}`;

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

function regionNodes(
  regions: readonly VisibleRegion[],
  layout: AtlasLayout,
  look: {
    marks: ReadonlyMap<string, WalkthroughMark>;
    marked: ReadonlyMap<string, number>;
    zoom: number;
    linked: ReadonlySet<string>;
    spots: ReadonlySet<string>;
  }
): RegionNode[] {
  return regions.map(({ box, open }) => {
    const parent =
      box.parent === null ? undefined : layout.boxes.get(box.parent);
    return {
      id: regionId(box.path),
      type: "region",
      position:
        parent === undefined
          ? { x: box.x, y: box.y }
          : { x: box.x - parent.x, y: box.y - parent.y },
      ...(parent === undefined ? {} : { parentId: regionId(parent.path) }),
      width: box.width,
      height: box.height,
      draggable: false,
      data: {
        box,
        open,
        mark: look.marks.get(box.path) ?? null,
        marked: look.marked.get(box.path) ?? 0,
        zoom: look.zoom,
        linked: look.linked.has(box.path),
        spot: look.spots.has(box.path),
      },
    };
  });
}

function partNodes(
  parts: ReadonlyMap<string, PlacedPart>,
  shown: readonly string[]
): PartNode[] {
  return shown.flatMap((id) => {
    const part = parts.get(id);
    if (part === undefined) {
      return [];
    }
    const { node, rect, scale } = part;
    return [
      {
        id: partId(id),
        type: "part",
        position: { x: rect.x, y: rect.y },
        width: rect.width,
        height: rect.height,
        zIndex: PART_LAYER,
        draggable: false,
        data: {
          label: node.label,
          detail: null,
          codeRef: node.ref,
          kind: node.kind,
          targetPosition: Position.Top,
          sourcePosition: Position.Bottom,
          scale,
        },
      },
    ];
  });
}

/**
 * The xyflow nodes and edges for one stop. Regions come from what the camera
 * sees, rebuilt only when the zoom crosses a bucket or a move ends, so a
 * flight re-renders a few times instead of every frame.
 */
export function useAtlasScene({
  layout,
  parts,
  scene,
  target,
  marks,
  marked,
}: {
  layout: AtlasLayout;
  parts: ReadonlyMap<string, PlacedPart>;
  scene: StopScene;
  target: Rect;
  marks: ReadonlyMap<string, WalkthroughMark>;
  marked: ReadonlyMap<string, number>;
}) {
  const zoom = useViewportStore((state) => zoomBucket(state.transform[2]));
  const paneWidth = useViewportStore((state) => state.width);
  const paneHeight = useViewportStore((state) => state.height);
  const [seen, setSeen] = useState<{ view: Rect; target: Rect }>({
    view: target,
    target,
  });
  // The departing and arriving views both stay drawn while the camera flies between them.
  const view = seen.target === target ? seen.view : union(seen.view, target);
  if (seen.target !== target) {
    setSeen({ view, target });
  }

  const onMoveEnd = useCallback(
    (_: unknown, { x, y, zoom: scale }: Viewport) => {
      if (paneWidth > 0 && paneHeight > 0) {
        setSeen((last) => ({
          target: last.target,
          view: {
            x: -x / scale,
            y: -y / scale,
            width: paneWidth / scale,
            height: paneHeight / scale,
          },
        }));
      }
    },
    [paneWidth, paneHeight]
  );

  const regions = useMemo(
    () => visibleRegions(layout, view, zoom, scene.paths),
    [layout, view, zoom, scene.paths]
  );

  const tethers = useMemo(
    () =>
      scene.parts.flatMap((id) => {
        const home = parts.get(id)?.node.in;
        return home === undefined ? [] : [{ part: id, home }];
      }),
    [scene.parts, parts]
  );
  const edgeEnds = useMemo(
    () =>
      new Set([
        ...scene.edges.flatMap(({ from, to }) => [from, to]),
        ...tethers.map(({ home }) => home),
      ]),
    [scene.edges, tethers]
  );

  const spots = useMemo(() => new Set(scene.spots), [scene.spots]);
  const nodes = useMemo((): CanvasNode[] => {
    const look = { marks, marked, zoom, linked: edgeEnds, spots };
    return [
      ...regionNodes(regions, layout, look),
      ...partNodes(parts, scene.parts),
    ];
  }, [
    regions,
    layout,
    marks,
    marked,
    zoom,
    edgeEnds,
    spots,
    parts,
    scene.parts,
  ]);

  const edges = useMemo((): DiagramFlowEdge[] => {
    const drawn = new Set(nodes.map(({ id }) => id));
    const endId = (end: string) =>
      parts.has(end) ? partId(end) : regionId(end);
    const links = scene.edges.flatMap((edge, index): DiagramFlowEdge[] => {
      const source = endId(edge.from);
      const end = endId(edge.to);
      if (!(drawn.has(source) && drawn.has(end))) {
        return [];
      }
      return [
        {
          id: `edge:${index}:${source}->${end}`,
          type: "diagram",
          source,
          target: end,
          zIndex: EDGE_LAYER,
          markerEnd: { type: MarkerType.ArrowClosed },
          data: { label: edge.label, dashed: false },
        },
      ];
    });
    // A dashed line from each part back to the file or folder it lives in.
    const homes = tethers.flatMap(({ part, home }): DiagramFlowEdge[] => {
      const source = regionId(home);
      const end = partId(part);
      return drawn.has(source) && drawn.has(end)
        ? [
            {
              id: `home:${part}`,
              type: "diagram",
              source,
              target: end,
              zIndex: EDGE_LAYER,
              data: { label: null, dashed: true },
            },
          ]
        : [];
    });
    return [...links, ...homes];
  }, [nodes, parts, scene.edges, tethers]);

  return { nodes, edges, onMoveEnd };
}
