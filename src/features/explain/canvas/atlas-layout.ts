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

/** Bucketed so a folder reflows only when its child count crosses a bucket. */
export function columnsFor(count: number): number {
  if (count <= 1) {
    return 1;
  }
  if (count <= 4) {
    return 2;
  }
  if (count <= 9) {
    return 3;
  }
  if (count <= 16) {
    return 4;
  }
  return count <= 36 ? 6 : 8;
}

/** Rows of `columns` cells, each cell after the ones before it, so a cell never moves because of a later sibling. */
function placeChildren(children: readonly TreeNode[]) {
  const columns = columnsFor(children.length);
  const offsets: { x: number; y: number }[] = [];
  let y = HEADER;
  let width = 0;
  for (let start = 0; start < children.length; start += columns) {
    const row = children.slice(start, start + columns);
    let x = PAD;
    let tallest = 0;
    for (const child of row) {
      offsets.push({ x, y });
      x += child.width + GAP;
      tallest = Math.max(tallest, child.height);
    }
    width = Math.max(width, x - GAP + PAD);
    y += tallest + GAP;
  }
  return { offsets, width, height: y - GAP + PAD };
}

function measure(node: TreeNode) {
  if (!(node.kind === "folder" || node.kind === "root")) {
    node.width = FILE_WIDTH;
    node.height = FILE_HEIGHT;
    return;
  }
  node.sorted = [...node.children.values()].sort(byName);
  for (const child of node.sorted) {
    measure(child);
  }
  const placed = placeChildren(node.sorted);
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
