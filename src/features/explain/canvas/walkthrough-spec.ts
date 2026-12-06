import {
  type JsonBlockKind,
  type ParsedJsonBlock,
  parseShow,
} from "../blocks/block-specs";
import type { DiagramNodeKind } from "../blocks/diagram/diagram-spec";
import { isRecord, oneOf, ref, text } from "../blocks/json-fields";
import type { CodeRef } from "../source/code-ref";

export const MAX_NODES = 10;
export const MAX_EDGES = 12;
export const MAX_STOPS = 10;

const LEADING_DOT_SLASH = /^\.\//;
const TRAILING_SLASHES = /\/+$/;

const SHOW_KINDS = [
  "excerpt",
  "steps",
  "sequence",
  "chart",
  "compare",
] as const satisfies readonly JsonBlockKind[];

const MARKS = ["new", "changed", "removed"] as const;
const NODE_KINDS: readonly DiagramNodeKind[] = [
  "entry",
  "step",
  "store",
  "external",
];

export type WalkthroughMark = (typeof MARKS)[number];

/** A part the model adds beside a real file or folder: a function, a type, a table. */
export interface WalkthroughNode {
  id: string;
  in: string;
  label: string;
  kind: DiagramNodeKind;
  ref: CodeRef | null;
}

export interface WalkthroughEdge {
  from: string;
  to: string;
  label: string | null;
}

export interface WalkthroughStop {
  headline: string;
  say: string | null;
  /** Node ids or repository paths. */
  focus: string[];
  marks: Map<string, WalkthroughMark>;
  show: ParsedJsonBlock | null;
}

export interface WalkthroughSpec {
  headline: string | null;
  nodes: WalkthroughNode[];
  edges: WalkthroughEdge[];
  stops: WalkthroughStop[];
}

function line(raw: string): object | null {
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((item) => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
    : [];
}

function walkthroughNode(input: object): WalkthroughNode | null {
  const id = text(input, "node");
  const inside = text(input, "in");
  if (id === null || inside === null) {
    return null;
  }
  return {
    id,
    in: inside,
    label: text(input, "label") ?? id,
    kind: oneOf(text(input, "kind"), NODE_KINDS) ?? "step",
    ref: ref(input, "ref"),
  };
}

function walkthroughEdge(input: object): WalkthroughEdge | null {
  const ends = strings(Reflect.get(input, "edge"));
  const [from, to] = ends;
  if (ends.length !== 2 || from === undefined || to === undefined) {
    return null;
  }
  return { from, to, label: text(input, "label") };
}

function stopMarks(value: unknown): Map<string, WalkthroughMark> {
  const marks = new Map<string, WalkthroughMark>();
  if (!isRecord(value)) {
    return marks;
  }
  for (const [target, mark] of Object.entries(value)) {
    const known = oneOf(typeof mark === "string" ? mark : null, MARKS);
    if (known !== null && target.trim().length > 0) {
      marks.set(target.trim(), known);
    }
  }
  return marks;
}

/** The first visual under `show` that parses as an allowed kind. */
function stopShow(value: unknown): ParsedJsonBlock | null {
  if (!isRecord(value)) {
    return null;
  }
  for (const kind of SHOW_KINDS) {
    const body: unknown = Reflect.get(value, kind);
    const parsed = isRecord(body) ? parseShow(kind, body) : null;
    if (parsed !== null) {
      return parsed;
    }
  }
  return null;
}

function walkthroughStop(input: object): WalkthroughStop | null {
  const headline = text(input, "stop");
  if (headline === null) {
    return null;
  }
  return {
    headline,
    say: text(input, "say"),
    focus: [...new Set(strings(Reflect.get(input, "focus")))],
    marks: stopMarks(Reflect.get(input, "mark")),
    show: stopShow(Reflect.get(input, "show")),
  };
}

function addLine(spec: WalkthroughSpec, input: object) {
  if ("walkthrough" in input) {
    spec.headline ??= text(input, "walkthrough");
  } else if ("node" in input) {
    const node = walkthroughNode(input);
    const taken = spec.nodes.some(({ id }) => id === node?.id);
    if (node !== null && !taken && spec.nodes.length < MAX_NODES) {
      spec.nodes.push(node);
    }
  } else if ("edge" in input) {
    const edge = walkthroughEdge(input);
    if (edge !== null && spec.edges.length < MAX_EDGES) {
      spec.edges.push(edge);
    }
  } else if ("stop" in input) {
    const stop = walkthroughStop(input);
    if (stop !== null && spec.stops.length < MAX_STOPS) {
      spec.stops.push(stop);
    }
  }
}

/**
 * Reads a walkthrough written as JSON Lines. Lines that are not one JSON
 * object are dropped, so a line still streaming in counts only once complete.
 */
export function parseWalkthrough(source: string): WalkthroughSpec | null {
  const spec: WalkthroughSpec = {
    headline: null,
    nodes: [],
    edges: [],
    stops: [],
  };
  for (const raw of source.split("\n")) {
    const input = line(raw.trim());
    if (input !== null) {
      addLine(spec, input);
    }
  }
  return spec.headline === null && spec.stops.length === 0 ? null : spec;
}

/** Every file and every folder above one, from a list of file paths. */
export function withFolders(files: Iterable<string>): Set<string> {
  const paths = new Set<string>();
  for (const file of files) {
    paths.add(file);
    for (
      let at = file.indexOf("/");
      at !== -1;
      at = file.indexOf("/", at + 1)
    ) {
      paths.add(file.slice(0, at));
    }
  }
  return paths;
}

/** A cited path as the atlas knows it: exact first, then the one path that ends with it. */
export function resolvePath(
  cited: string,
  paths: ReadonlySet<string>
): string | null {
  const clean = cited
    .trim()
    .replace(LEADING_DOT_SLASH, "")
    .replace(TRAILING_SLASHES, "");
  if (clean.length === 0) {
    return null;
  }
  if (paths.has(clean)) {
    return clean;
  }
  const suffix = `/${clean}`;
  let found: string | null = null;
  for (const path of paths) {
    if (path.endsWith(suffix)) {
      if (found !== null) {
        return null;
      }
      found = path;
    }
  }
  return found;
}

function resolvedNodes(
  nodes: readonly WalkthroughNode[],
  paths: ReadonlySet<string>
): WalkthroughNode[] {
  return nodes.flatMap((node) => {
    const inside = resolvePath(node.in, paths);
    return inside === null ? [] : [{ ...node, in: inside }];
  });
}

/**
 * Keeps only targets the atlas can show. Node ids win over paths; every
 * unknown target is dropped on its own, so a stop keeps its text even when
 * nothing it names survives.
 */
export function resolveTargets(
  spec: WalkthroughSpec,
  paths: ReadonlySet<string>
): WalkthroughSpec {
  const nodes = resolvedNodes(spec.nodes, paths);
  const ids = new Set(nodes.map(({ id }) => id));
  const target = (cited: string) =>
    ids.has(cited) ? cited : resolvePath(cited, paths);
  const edges = spec.edges.flatMap((edge) => {
    const from = target(edge.from);
    const to = target(edge.to);
    return from === null || to === null || from === to
      ? []
      : [{ ...edge, from, to }];
  });
  const stops = spec.stops.map((stop) => ({
    ...stop,
    focus: [...new Set(stop.focus.map(target).filter((each) => each !== null))],
    marks: new Map(
      [...stop.marks].flatMap(([cited, mark]) => {
        const found = target(cited);
        return found === null ? [] : [[found, mark] as const];
      })
    ),
  }));
  return { ...spec, nodes, edges, stops };
}
