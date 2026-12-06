import { useViewportStore } from "@xyflow/react";
import type { AtlasBox, AtlasLayout, Rect } from "./atlas-layout";

/** Below this zoom file cells hide their names, so a spotted file gets a label. */
export const FILE_TEXT_ZOOM = 0.4;

/** Screen pixels: the ring sits this far outside its box (ring plus gap, as drawn by the region). */
const RING_OUTSET = 6;
const LABEL_GAP = 4;
const LABEL_HEIGHT = 20;
const LABEL_PAD = 6;
/** A little over one character of the monospace label at text-xs, so the room kept for a label is never short of the label. */
const CHAR_WIDTH = 8.4;
const MAX_LEVELS = 6;

export interface SpotLabel {
  path: string;
  name: string;
  rect: Rect;
  /** A line from a lifted label down (or up) to its ring, so it never reads as a neighbour's. */
  leader: Rect | null;
}

function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/** Where one label can go: right above or below its ring, then lifted further on either side. */
function candidates(
  ring: Rect,
  width: number
): { rect: Rect; leader: Rect | null }[] {
  return Array.from({ length: MAX_LEVELS }, (_, level) => {
    const lift = level * (LABEL_HEIGHT + LABEL_GAP);
    const above = ring.y - LABEL_GAP - LABEL_HEIGHT - lift;
    const below = ring.y + ring.height + LABEL_GAP + lift;
    const leaderX = ring.x + 2;
    return [
      {
        rect: { x: ring.x, y: above, width, height: LABEL_HEIGHT },
        leader:
          level === 0
            ? null
            : {
                x: leaderX,
                y: above + LABEL_HEIGHT,
                width: 1,
                height: ring.y - above - LABEL_HEIGHT,
              },
      },
      {
        rect: { x: ring.x, y: below, width, height: LABEL_HEIGHT },
        leader:
          level === 0
            ? null
            : {
                x: leaderX,
                y: ring.y + ring.height,
                width: 1,
                height: below - ring.y - ring.height,
              },
      },
    ];
  }).flat();
}

/**
 * Screen places for the names of the spotted files, each right above or
 * below its ring when free, so two neighbours never print over each other.
 * Labels are placed right to left, so a lifted label's leader runs down the
 * left edge, clear of the label of the box to its right.
 */
export function placeSpotLabels(
  boxes: readonly AtlasBox[],
  [x, y, zoom]: readonly [number, number, number]
): SpotLabel[] {
  const rings = boxes
    .map((box) => ({
      box,
      ring: {
        x: x + box.x * zoom - RING_OUTSET,
        y: y + box.y * zoom - RING_OUTSET,
        width: box.width * zoom + RING_OUTSET * 2,
        height: box.height * zoom + RING_OUTSET * 2,
      },
    }))
    .sort((a, b) => b.ring.x - a.ring.x || a.ring.y - b.ring.y);
  const placed: SpotLabel[] = [];
  const clearOf = (rect: Rect, others: readonly Rect[]) =>
    others.every((other) => !overlaps(rect, other));
  for (const { box, ring } of rings) {
    const width = box.name.length * CHAR_WIDTH + LABEL_PAD * 2;
    const options = candidates(ring, width);
    const labels = placed.map((label) => label.rect);
    const otherRings = rings.flatMap((other) =>
      other.box === box ? [] : [other.ring]
    );
    const { rect, leader } = options.find(({ rect: at }) =>
      clearOf(at, [...labels, ...otherRings])
    ) ??
      options.find(({ rect: at }) => clearOf(at, labels)) ??
      options[0] ?? { rect: ring, leader: null };
    placed.push({ path: box.path, name: box.name, rect, leader });
  }
  return placed;
}

/** The names of the files a stop points at, drawn above the map at a fixed size once file cells hide theirs. */
export function SpotLabels({
  layout,
  spots,
}: {
  layout: AtlasLayout;
  spots: readonly string[];
}) {
  const x = useViewportStore((state) => state.transform[0]);
  const y = useViewportStore((state) => state.transform[1]);
  const zoom = useViewportStore((state) => state.transform[2]);
  if (zoom >= FILE_TEXT_ZOOM) {
    return null;
  }
  const files = spots.flatMap((path) => {
    const box = layout.boxes.get(path);
    return box?.kind === "file" || box?.kind === "ghost" ? [box] : [];
  });
  const labels = placeSpotLabels(files, [x, y, zoom]);
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-5 overflow-hidden"
      data-slot="atlas-spot-labels"
    >
      {labels.map(({ path, name, rect, leader }) => (
        <div key={path}>
          {leader === null ? null : (
            <span
              className="bg-primary absolute"
              style={{
                left: leader.x,
                top: leader.y,
                width: leader.width,
                height: leader.height,
              }}
            />
          )}
          <span
            className="bg-primary text-primary-foreground absolute w-max rounded-sm px-1.5 font-mono text-xs leading-5 whitespace-nowrap"
            style={{ left: rect.x, top: rect.y, height: rect.height }}
          >
            {name}
          </span>
        </div>
      ))}
    </div>
  );
}
