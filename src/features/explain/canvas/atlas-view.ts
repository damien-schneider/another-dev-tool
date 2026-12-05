import type { AtlasBox, AtlasLayout, Rect } from "./atlas-layout";

export const ZOOM_BUCKETS = [0.02, 0.05, 0.1, 0.2, 0.4, 0.8, 1.5] as const;
export const MAX_REGIONS = 1500;
/** A folder this wide on screen opens to show what it holds. */
export const OPEN_WIDTH = 240;

export interface VisibleRegion {
  box: AtlasBox;
  /** Whether any child is shown. A closed folder shows its child count instead. */
  open: boolean;
}

/** The largest bucket at or below `zoom`, so a camera flight re-renders a handful of times, not every frame. */
export function zoomBucket(zoom: number): number {
  let bucket: number = ZOOM_BUCKETS[0];
  for (const each of ZOOM_BUCKETS) {
    if (each <= zoom) {
      bucket = each;
    }
  }
  return bucket;
}

function intersects(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

const holdsChildren = (box: AtlasBox) =>
  box.kind === "folder" || box.kind === "root";

class Regions {
  readonly shown = new Map<string, AtlasBox>();
  readonly layout: AtlasLayout;

  constructor(layout: AtlasLayout) {
    this.layout = layout;
  }

  get full() {
    return this.shown.size >= MAX_REGIONS;
  }

  /** Adds a box after its ancestors, so a parent always comes before its children. */
  add(box: AtlasBox) {
    if (this.shown.has(box.path) || this.full) {
      return;
    }
    const parent =
      box.parent === null ? null : this.layout.boxes.get(box.parent);
    if (parent !== undefined && parent !== null) {
      this.add(parent);
    }
    if (!this.full) {
      this.shown.set(box.path, box);
    }
  }

  children(box: AtlasBox): AtlasBox[] {
    return box.children
      .map((path) => this.layout.boxes.get(path))
      .filter((child) => child !== undefined);
  }
}

function addOverview(regions: Regions, viewport: Rect) {
  const queue = [regions.layout.root];
  for (const box of queue) {
    if (intersects(box, viewport) && box.depth <= 2) {
      regions.add(box);
      for (const child of regions.children(box)) {
        queue.push(child);
      }
    }
  }
}

const knownBoxes = (regions: Regions, focus: readonly string[]) =>
  focus.flatMap((path) => regions.layout.boxes.get(path) ?? []);

/** The focus itself, with its ancestors, before anything else can fill the cap. */
function addFocus(regions: Regions, focus: readonly string[]) {
  for (const box of knownBoxes(regions, focus)) {
    regions.add(box);
  }
}

/** The focus's children and siblings, so an opened folder never shows a lone file. */
function addFocusNeighbours(regions: Regions, focus: readonly string[]) {
  const { boxes } = regions.layout;
  for (const box of knownBoxes(regions, focus)) {
    const parent = box.parent === null ? undefined : boxes.get(box.parent);
    const near = [
      ...regions.children(box),
      ...(parent ? regions.children(parent) : []),
    ];
    for (const each of near) {
      regions.add(each);
    }
  }
}

function addOpened(regions: Regions, viewport: Rect, zoom: number) {
  const queue = [regions.layout.root];
  for (const box of queue) {
    if (regions.full) {
      return;
    }
    const opens =
      holdsChildren(box) &&
      intersects(box, viewport) &&
      box.width * zoom >= OPEN_WIDTH;
    if (opens) {
      const inView = regions
        .children(box)
        .filter((child) => intersects(child, viewport));
      for (const child of inView) {
        regions.add(child);
        queue.push(child);
      }
    }
  }
}

/**
 * The boxes worth drawing: the focus with its ancestors, the top two levels
 * in view, the focus's children and siblings, then whatever opens at this
 * zoom. Capped, so a repository of any size stays drawable, and the focus
 * comes first so the cap never drops it.
 */
export function visibleRegions(
  layout: AtlasLayout,
  viewport: Rect,
  zoom: number,
  focus: readonly string[]
): VisibleRegion[] {
  const regions = new Regions(layout);
  addFocus(regions, focus);
  addOverview(regions, viewport);
  addFocusNeighbours(regions, focus);
  addOpened(regions, viewport, zoom);
  return [...regions.shown.values()].map((box) => ({
    box,
    open: box.children.some((path) => regions.shown.has(path)),
  }));
}
