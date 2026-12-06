import { layoutDiagram } from "../blocks/diagram/diagram-layout";
import type { DiagramSpec } from "../blocks/diagram/diagram-spec";
import { type AtlasLayout, boundsOf, type Rect } from "./atlas-layout";
import { findSpot, heavy, keepClear, obstacleIndex } from "./part-placement";
import { expectedZoom } from "./use-walkthrough-camera";
import type {
  WalkthroughEdge,
  WalkthroughMark,
  WalkthroughNode,
  WalkthroughSpec,
  WalkthroughStop,
} from "./walkthrough-spec";

/** Where one overlay part sits on the atlas, and how much it is enlarged to stay readable. */
export interface PlacedPart {
  node: WalkthroughNode;
  rect: Rect;
  scale: number;
}

function diagramOf(
  nodes: readonly WalkthroughNode[],
  edges: readonly WalkthroughEdge[]
): DiagramSpec {
  const ids = new Set(nodes.map(({ id }) => id));
  return {
    title: null,
    direction: "down",
    nodes: nodes.map((node) => ({
      id: node.id,
      label: node.label,
      detail: null,
      ref: node.ref,
      group: null,
      kind: node.kind,
    })),
    edges: edges
      .filter(({ from, to }) => ids.has(from) && ids.has(to))
      .map(({ from, to, label }) => ({ from, to, label, dashed: false })),
  };
}

/** Parts that share a box, laid out together so edges between them read top to bottom. */
function groupLayout(nodes: readonly WalkthroughNode[], spec: WalkthroughSpec) {
  const drawn = layoutDiagram(diagramOf(nodes, spec.edges));
  const members = drawn.nodes.flatMap((item) => {
    const node = nodes.find(({ id }) => id === item.id);
    return node === undefined
      ? []
      : [
          {
            node,
            x: item.position.x,
            y: item.position.y,
            width: item.width ?? 0,
            height: item.height ?? 0,
          },
        ];
  });
  const left = Math.min(...members.map(({ x }) => x));
  const top = Math.min(...members.map(({ y }) => y));
  return {
    members: members.map((member) => ({
      ...member,
      x: member.x - left,
      y: member.y - top,
    })),
    width: Math.max(...members.map(({ x, width }) => x - left + width)),
    height: Math.max(...members.map(({ y, height }) => y - top + height)),
  };
}

/**
 * Places the parts a stop draws, each group of one box near that box and
 * clear of file cells, folder names, the stop's focus and the other parts.
 * The same stop always gets the same places.
 */
export function placeParts(
  layout: AtlasLayout,
  spec: WalkthroughSpec,
  look: {
    shown?: readonly string[];
    focus?: readonly string[];
    scale?: number;
  } = {}
): Map<string, PlacedPart> {
  const {
    shown = spec.nodes.map(({ id }) => id),
    focus = [],
    scale = 1,
  } = look;
  const wanted = new Set(shown);
  const nodes = spec.nodes.filter(({ id }) => wanted.has(id));
  const homes = nodes.map((node) => node.in);
  const avoid = keepClear(layout, [...focus, ...homes]);
  const placed = new Map<string, PlacedPart>();
  for (const [inside, group] of Map.groupBy(nodes, (node) => node.in)) {
    const home = layout.boxes.get(inside);
    if (home === undefined) {
      continue;
    }
    const drawn = groupLayout(group, spec);
    const spot = findSpot(obstacleIndex(layout), avoid, home, {
      width: drawn.width * scale,
      height: drawn.height * scale,
    });
    avoid.push(heavy(spot));
    for (const { node, x, y, width, height } of drawn.members) {
      placed.set(node.id, {
        node,
        scale,
        rect: {
          x: spot.x + x * scale,
          y: spot.y + y * scale,
          width: width * scale,
          height: height * scale,
        },
      });
    }
  }
  return placed;
}

function isUnder(path: string, folder: string): boolean {
  return folder === "" || path === folder || path.startsWith(`${folder}/`);
}

/** What one stop draws: its own parts and edges only, so each stop builds on a quiet map. */
export interface StopScene {
  parts: string[];
  edges: WalkthroughEdge[];
  /** Atlas paths the stop must keep drawn: its focus, its edges' ends, and the homes of its parts. */
  paths: string[];
  /** Where the reader should look: the focused paths and the homes of the focused parts, outlined at any zoom. */
  spots: string[];
}

export function stopScene(
  spec: WalkthroughSpec,
  stop: WalkthroughStop | undefined
): StopScene {
  if (stop === undefined) {
    return { parts: [], edges: [], paths: [], spots: [] };
  }
  const byId = new Map(spec.nodes.map((node) => [node.id, node]));
  const focus = new Set(stop.focus);
  const focusPaths = stop.focus.filter((target) => !byId.has(target));
  const touches = (end: string) => {
    if (focus.has(end)) {
      return true;
    }
    const node = byId.get(end);
    return (
      node !== undefined &&
      focusPaths.some((folder) => isUnder(node.in, folder))
    );
  };
  const edges = spec.edges.filter(
    ({ from, to }) => touches(from) || touches(to)
  );
  const ends = edges.flatMap(({ from, to }) => [from, to]);
  const targets = [...new Set([...stop.focus, ...ends])];
  const parts = targets.filter((target) => byId.has(target));
  const homes = parts.flatMap((id) => byId.get(id)?.in ?? []);
  return {
    parts,
    edges,
    paths: [
      ...new Set([...targets.filter((target) => !byId.has(target)), ...homes]),
    ],
    spots: [
      ...new Set(stop.focus.map((target) => byId.get(target)?.in ?? target)),
    ].filter((path) => path !== ""),
  };
}

/** A focused part's file comes into frame with it, so the reader sees where it lives; a folder would pull the camera too far out. */
function homeFile(layout: AtlasLayout, part: PlacedPart | undefined): string[] {
  const home = part === undefined ? undefined : layout.boxes.get(part.node.in);
  return home?.kind === "file" || home?.kind === "ghost" ? [home.path] : [];
}

/** The camera's target: every focused box and part, or the whole atlas. */
export function stopBounds(
  layout: AtlasLayout,
  parts: ReadonlyMap<string, PlacedPart>,
  stop: WalkthroughStop | undefined
): Rect {
  const focus = stop?.focus ?? [];
  const homes = focus.flatMap((target) => homeFile(layout, parts.get(target)));
  const rects = new Map([...parts].map(([id, { rect }]) => [id, rect]));
  // Every part the stop draws is in frame, not only the focused ones: a part
  // cut off at the pane's edge reads as a mistake.
  return boundsOf(layout, [...focus, ...homes, ...parts.keys()], rects);
}

/**
 * Whether the stop is about parts. A stop that only points at areas, like
 * the zoom-out at the end, shows the parts inside them as context at their
 * own size, so they don't cover the neighbours it names.
 */
function focusesPart(
  spec: WalkthroughSpec,
  stop: WalkthroughStop | undefined
): boolean {
  return (
    stop?.focus.some((target) => spec.nodes.some(({ id }) => id === target)) ??
    false
  );
}

/** A part is never drawn smaller on screen than this share of its diagram size, when enlarging can help it. */
export const READABLE_ZOOM = 0.8;
const MAX_PART_SCALE = 16;

/**
 * The stop's parts, enlarged so they read at the zoom the stop lands at.
 * Enlarging parts can widen the frame and zoom out further, so a few rounds
 * settle it, keeping whichever round shows the parts largest on screen.
 */
export function stopParts(
  layout: AtlasLayout,
  spec: WalkthroughSpec,
  stop: WalkthroughStop | undefined,
  shown: readonly string[],
  pane: { width: number; height: number }
): Map<string, PlacedPart> {
  const look = { shown, focus: stop?.focus ?? [] };
  let parts = placeParts(layout, spec, look);
  if (!focusesPart(spec, stop) || pane.width <= 0 || pane.height <= 0) {
    return parts;
  }
  let best = { parts, onScreen: 0 };
  let scale = 1;
  for (let round = 0; round < 4; round++) {
    const onScreen =
      scale * expectedZoom(stopBounds(layout, parts, stop), pane);
    if (onScreen > best.onScreen) {
      best = { parts, onScreen };
    }
    const next = Math.min(MAX_PART_SCALE, scale * (READABLE_ZOOM / onScreen));
    if (onScreen >= READABLE_ZOOM * 0.95 || next <= scale * 1.05) {
      break;
    }
    scale = next;
    parts = placeParts(layout, spec, { ...look, scale });
  }
  return best.parts;
}

/**
 * The marks on the map. The app's own change list wins for any path it
 * knows; the stop's marks fill in the rest.
 */
export function mergedMarks(
  changes: ReadonlyMap<string, WalkthroughMark>,
  stop: WalkthroughStop | undefined
): Map<string, WalkthroughMark> {
  const marks = new Map(stop?.marks ?? []);
  for (const [path, mark] of changes) {
    marks.set(path, mark);
  }
  return marks;
}

/** How many marked paths each folder holds, so a closed folder still says something changed inside. */
export function marksInside(
  marks: ReadonlyMap<string, WalkthroughMark>
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const path of marks.keys()) {
    for (
      let at = path.indexOf("/");
      at !== -1;
      at = path.indexOf("/", at + 1)
    ) {
      const folder = path.slice(0, at);
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
    counts.set("", (counts.get("") ?? 0) + 1);
  }
  return counts;
}

/** The folders from the root down to where the stop looks: the "you are here" trail. */
export function trailOf(
  spec: WalkthroughSpec,
  stop: WalkthroughStop | undefined
): string[] {
  const first = stop?.focus[0];
  if (first === undefined) {
    return [];
  }
  const node = spec.nodes.find(({ id }) => id === first);
  return pathTrail(node?.in ?? first);
}

/** Every folder from the root down to `path`, then `path` itself; the root ("") has none. */
export function pathTrail(path: string): string[] {
  if (path === "") {
    return [];
  }
  const segments = path.split("/");
  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
}

/**
 * Once the reader explores, the last stop's parts and links leave the map so
 * every area can be seen and selected. Its open folders stay open.
 */
export function exploreScene(scene: StopScene): StopScene {
  return { parts: [], edges: [], paths: scene.paths, spots: [] };
}
