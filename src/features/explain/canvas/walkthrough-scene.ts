import { layoutDiagram } from "../blocks/diagram/diagram-layout";
import type { DiagramSpec } from "../blocks/diagram/diagram-spec";
import { type AtlasLayout, boundsOf, GAP, type Rect } from "./atlas-layout";
import type {
  WalkthroughEdge,
  WalkthroughMark,
  WalkthroughNode,
  WalkthroughSpec,
  WalkthroughStop,
} from "./walkthrough-spec";

/** Where one overlay part sits on the atlas, with its node position from the diagram layout. */
export interface PlacedPart {
  node: WalkthroughNode;
  rect: Rect;
}

/**
 * Places the model's parts beside the box they live in. Parts that share a
 * box are laid out together with the diagram layout, so edges between them
 * read top to bottom. Positions depend only on the walkthrough, never on the
 * stop, so a part never jumps while the reader steps through.
 */
export function placeParts(
  layout: AtlasLayout,
  spec: WalkthroughSpec
): Map<string, PlacedPart> {
  const placed = new Map<string, PlacedPart>();
  const groups = Map.groupBy(spec.nodes, (node) => node.in);
  for (const [inside, nodes] of groups) {
    const anchor = layout.boxes.get(inside);
    if (anchor === undefined) {
      continue;
    }
    const ids = new Set(nodes.map(({ id }) => id));
    const diagram: DiagramSpec = {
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
      edges: spec.edges
        .filter(({ from, to }) => ids.has(from) && ids.has(to))
        .map(({ from, to, label }) => ({ from, to, label, dashed: false })),
    };
    const drawn = layoutDiagram(diagram);
    const origin = { x: anchor.x + anchor.width + GAP * 3, y: anchor.y };
    for (const item of drawn.nodes) {
      const node = nodes.find(({ id }) => id === item.id);
      if (node !== undefined) {
        placed.set(node.id, {
          node,
          rect: {
            x: origin.x + item.position.x,
            y: origin.y + item.position.y,
            width: item.width ?? 0,
            height: item.height ?? 0,
          },
        });
      }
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
}

export function stopScene(
  spec: WalkthroughSpec,
  stop: WalkthroughStop | undefined
): StopScene {
  if (stop === undefined) {
    return { parts: [], edges: [], paths: [] };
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
  return boundsOf(layout, [...focus, ...homes], rects);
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
  const path = node?.in ?? first;
  const segments = path.split("/");
  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
}
