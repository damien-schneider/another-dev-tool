import type { AtlasLayout, Rect } from "./atlas-layout";
import { GAP } from "./atlas-layout";

interface Size {
  width: number;
  height: number;
}

export interface Obstacle {
  rect: Rect;
  /** How bad covering it is: a folder's name beats a blank file cell, a focused box beats both. */
  weight: number;
}

const CELL = 1024;
const NAME_WEIGHT = 3;
const HEAVY = 50;
const RINGS = 24;

/** Atlas boxes bucketed on a coarse grid, so a placement only checks what lies near it. */
export interface ObstacleIndex {
  cells: Map<string, Obstacle[]>;
}

const cellKey = (column: number, row: number) => `${column}:${row}`;

function cellsOf(rect: Rect): string[] {
  const keys: string[] = [];
  const right = Math.floor((rect.x + rect.width) / CELL);
  const bottom = Math.floor((rect.y + rect.height) / CELL);
  for (let column = Math.floor(rect.x / CELL); column <= right; column++) {
    for (let row = Math.floor(rect.y / CELL); row <= bottom; row++) {
      keys.push(cellKey(column, row));
    }
  }
  return keys;
}

function insert(index: ObstacleIndex, obstacle: Obstacle) {
  for (const key of cellsOf(obstacle.rect)) {
    const bucket = index.cells.get(key);
    if (bucket === undefined) {
      index.cells.set(key, [obstacle]);
    } else {
      bucket.push(obstacle);
    }
  }
}

const indexes = new WeakMap<AtlasLayout, ObstacleIndex>();

/** File cells and folder name strips: what a part must not hide. Built once per layout. */
export function obstacleIndex(layout: AtlasLayout): ObstacleIndex {
  const known = indexes.get(layout);
  if (known !== undefined) {
    return known;
  }
  const index: ObstacleIndex = { cells: new Map() };
  indexes.set(layout, index);
  for (const box of layout.boxes.values()) {
    if (box.kind === "folder") {
      insert(index, {
        rect: { x: box.x, y: box.y, width: box.width, height: box.header },
        weight: NAME_WEIGHT,
      });
    } else if (box.kind !== "root") {
      insert(index, { rect: box, weight: 1 });
    }
  }
  return index;
}

function overlap(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/** How much a rectangle would hide, weighted; 0 means it sits in free space. */
function cost(
  index: ObstacleIndex,
  extra: readonly Obstacle[],
  rect: Rect
): number {
  const seen = new Set<Obstacle>();
  let total = 0;
  const count = (obstacle: Obstacle) => {
    if (!seen.has(obstacle)) {
      seen.add(obstacle);
      total += obstacle.weight * overlap(obstacle.rect, rect);
    }
  };
  for (const key of cellsOf(rect)) {
    for (const obstacle of index.cells.get(key) ?? []) {
      count(obstacle);
    }
  }
  for (const obstacle of extra) {
    count(obstacle);
  }
  return total;
}

/** Spots around `home`, nearest first: beside it, then rings further out. */
function candidates(home: Rect, size: Size): { x: number; y: number }[] {
  const beside = [
    { x: home.x + home.width + GAP * 2, y: home.y },
    { x: home.x - size.width - GAP * 2, y: home.y },
    { x: home.x, y: home.y + home.height + GAP * 2 },
    { x: home.x, y: home.y - size.height - GAP * 2 },
  ];
  const step = Math.max(GAP * 4, Math.min(size.width, size.height) / 2);
  const centre = {
    x: home.x + home.width / 2 - size.width / 2,
    y: home.y + home.height / 2 - size.height / 2,
  };
  const ring: { x: number; y: number; distance: number }[] = [];
  for (let k = 1; k <= RINGS; k++) {
    for (let i = -k; i <= k; i++) {
      for (const [dx, dy] of [
        [i, -k],
        [i, k],
        [-k, i],
        [k, i],
      ] as const) {
        ring.push({
          x: centre.x + dx * step,
          y: centre.y + dy * step,
          distance: Math.hypot(dx, dy),
        });
      }
    }
  }
  ring.sort((a, b) => a.distance - b.distance);
  return [...beside, ...ring];
}

/**
 * The nearest spot beside `home` where a box of `size` hides nothing, or the
 * spot that hides least when the map is full there. A dashed tether ties the
 * part back to its home, so a spot a little further away still reads.
 */
export function findSpot(
  index: ObstacleIndex,
  avoid: readonly Obstacle[],
  home: Rect,
  size: Size
): Rect {
  let best: Rect | null = null;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const { x, y } of candidates(home, size)) {
    const rect = { x, y, ...size };
    const hidden = cost(index, avoid, rect);
    if (hidden === 0) {
      return rect;
    }
    if (hidden < bestCost) {
      best = rect;
      bestCost = hidden;
    }
  }
  return best ?? { x: home.x + home.width + GAP * 2, y: home.y, ...size };
}

/** A box a part must never cover: a focused file, a part's home, a part already placed. */
export function heavy(rect: Rect): Obstacle {
  return { rect, weight: HEAVY };
}

/** What a stop keeps clear on top of the atlas: focused files whole, focused folders' names. */
export function keepClear(
  layout: AtlasLayout,
  paths: readonly string[]
): Obstacle[] {
  return paths.flatMap((path) => {
    const box = layout.boxes.get(path);
    if (box === undefined || box.kind === "root") {
      return [];
    }
    return box.kind === "folder"
      ? [heavy({ x: box.x, y: box.y, width: box.width, height: box.header })]
      : [heavy(box)];
  });
}
