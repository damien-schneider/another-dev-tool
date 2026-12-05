import type { Atlas } from "@/lib/explain-ipc-types";

export const FILE_WIDTH = 180;
export const FILE_HEIGHT = 44;
export const HEADER = 32;
export const PAD = 12;
export const GAP = 8;

export type AtlasBoxKind = "root" | "folder" | "file" | "ghost" | "collapsed";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AtlasBox extends Rect {
  /** Repository path; the root is "". */
  path: string;
  name: string;
  kind: AtlasBoxKind;
  parent: string | null;
  depth: number;
  /** Height of a folder's name strip; 0 for files. */
  header: number;
  /** Paths of the direct children, in layout order. */
  children: string[];
  /** Direct children, or the files folded into a collapsed folder. */
  childCount: number;
}

export interface AtlasLayout {
  root: AtlasBox;
  boxes: Map<string, AtlasBox>;
}

interface TreeNode {
  path: string;
  name: string;
  kind: AtlasBoxKind;
  folded: number;
  /** Files under it, filled by `measure`. */
  files: number;
  header: number;
  children: Map<string, TreeNode>;
  /** Filled by `measure`: the children in layout order and where each sits. */
  sorted: TreeNode[];
  offsets: { x: number; y: number }[];
  width: number;
  height: number;
}

function treeNode(path: string, kind: AtlasBoxKind, folded = 0): TreeNode {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return {
    path,
    name,
    kind,
    folded,
    files: 0,
    header: 0,
    children: new Map(),
    sorted: [],
    offsets: [],
    width: 0,
    height: 0,
  };
}

const isFolder = (node: TreeNode) =>
  node.kind === "folder" || node.kind === "collapsed";

/** The folder that holds `path`, created on the way down; null when a file or collapsed folder is in the way. */
function folderFor(root: TreeNode, path: string): TreeNode | null {
  let node = root;
  for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1)) {
    const dir = path.slice(0, at);
    let next = node.children.get(dir);
    if (next === undefined) {
      next = treeNode(dir, "folder");
      node.children.set(dir, next);
    }
    if (next.kind !== "folder") {
      return null;
    }
    node = next;
  }
  return node;
}

function add(root: TreeNode, leaf: TreeNode) {
  const folder = folderFor(root, leaf.path);
  if (folder !== null && !folder.children.has(leaf.path)) {
    folder.children.set(leaf.path, leaf);
  }
}

function buildTree(atlas: Atlas, ghosts: readonly string[]): TreeNode {
  const root = treeNode("", "root");
  for (const { path } of atlas.files) {
    add(root, treeNode(path, "file"));
  }
  for (const { dir, files } of atlas.collapsed) {
    add(root, treeNode(dir, "collapsed", files));
  }
  for (const path of ghosts) {
    add(root, treeNode(path, "ghost"));
  }
  return root;
}

function byName(a: TreeNode, b: TreeNode): number {
  if (isFolder(a) !== isFolder(b)) {
    return isFolder(a) ? -1 : 1;
  }
  if (a.name === b.name) {
    return 0;
  }
  return a.name < b.name ? -1 : 1;
}

/** The shape every folder aims for, close to the pane the atlas is shown in. */
export const TARGET_SHAPE = 1.2;
const MAX_HEADER = 1024;

/**
 * A folder's header grows with the files under it, so its name stays
 * readable at the zoom that shows the whole folder. Doubling steps keep it
 * from changing on every new file.
 */
export function headerFor(files: number): number {
  let header = HEADER;
  while (header < MAX_HEADER && 8 * Math.sqrt(files) >= header * 2) {
    header *= 2;
  }
  return header;
}

interface Size {
  width: number;
  height: number;
}

/**
 * How wide a row may grow before child `index` wraps: the width of a
 * target-shaped folder holding `slots` children as big as the ones so far.
 * It reads only earlier siblings, so a later sibling never moves an earlier one.
 */
function rowLimit(area: number, index: number, slots: number): number {
  return Math.sqrt(TARGET_SHAPE * (area / (index + 1)) * slots);
}

/** Rows filled left to right, each child after the ones before it. */
export function placeChildren(children: readonly Size[], header: number) {
  // The child count, rounded up to a power of two, so rows rewrap only when it crosses one.
  const slots = 2 ** Math.ceil(Math.log2(Math.max(1, children.length)));
  const offsets: { x: number; y: number }[] = [];
  let area = 0;
  let x = PAD;
  let y = header;
  let tallest = 0;
  // An empty folder still gets a box as wide as one file.
  let width = FILE_WIDTH + 2 * PAD;
  children.forEach((child, index) => {
    area += (child.width + GAP) * (child.height + GAP);
    if (x > PAD && x + child.width > PAD + rowLimit(area, index, slots)) {
      y += tallest + GAP;
      x = PAD;
      tallest = 0;
    }
    offsets.push({ x, y });
    x += child.width + GAP;
    tallest = Math.max(tallest, child.height);
    width = Math.max(width, x - GAP + PAD);
  });
  return { offsets, width, height: y + tallest + PAD };
}

function measure(node: TreeNode) {
  if (!(node.kind === "folder" || node.kind === "root")) {
    node.width = FILE_WIDTH;
    node.height = FILE_HEIGHT;
    node.files = node.kind === "collapsed" ? node.folded : 1;
    return;
  }
  node.sorted = [...node.children.values()].sort(byName);
  for (const child of node.sorted) {
    measure(child);
  }
  node.files = node.sorted.reduce((sum, child) => sum + child.files, 0);
  // The root's name is in the breadcrumb, and a fixed header keeps the top-level areas in place.
  node.header = node.kind === "root" ? HEADER : headerFor(node.files);
  const placed = placeChildren(node.sorted, node.header);
  node.offsets = placed.offsets;
  node.width = placed.width;
  node.height = placed.height;
}

function place(
  node: TreeNode,
  at: { x: number; y: number; depth: number; parent: string | null },
  boxes: Map<string, AtlasBox>
) {
  const children = node.sorted;
  boxes.set(node.path, {
    path: node.path,
    name: node.name,
    kind: node.kind,
    parent: at.parent,
    depth: at.depth,
    x: at.x,
    y: at.y,
    width: node.width,
    height: node.height,
    header: node.header,
    children: children.map(({ path }) => path),
    childCount: node.kind === "collapsed" ? node.folded : children.length,
  });
  children.forEach((child, index) => {
    const offset = node.offsets[index] ?? { x: 0, y: 0 };
    place(
      child,
      {
        x: at.x + offset.x,
        y: at.y + offset.y,
        depth: at.depth + 1,
        parent: node.path,
      },
      boxes
    );
  });
}

/** One stable map of the repository: the same file list always gives the same boxes. */
export function layoutAtlas(
  atlas: Atlas,
  ghosts: readonly string[] = []
): AtlasLayout {
  const tree = buildTree(atlas, ghosts);
  measure(tree);
  const boxes = new Map<string, AtlasBox>();
  place(tree, { x: 0, y: 0, depth: 0, parent: null }, boxes);
  const root = boxes.get("");
  if (root === undefined) {
    throw new Error("The atlas lost its root box");
  }
  return { root, boxes };
}

/** The smallest rectangle around every target, or the whole atlas when none is known. */
export function boundsOf(
  layout: AtlasLayout,
  targets: readonly string[],
  overlays: ReadonlyMap<string, Rect> = new Map()
): Rect {
  const rects = targets
    .map((target) => overlays.get(target) ?? layout.boxes.get(target))
    .filter((rect) => rect !== undefined);
  if (rects.length === 0) {
    const { x, y, width, height } = layout.root;
    return { x, y, width, height };
  }
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}
