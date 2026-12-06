import type { CodeRef } from "../../source/code-ref";
import { flag, oneOf, records, ref, text } from "../json-fields";

export type DiagramNodeKind = "entry" | "store" | "external" | "step";

export interface DiagramNodeSpec {
  id: string;
  label: string;
  detail: string | null;
  ref: CodeRef | null;
  group: string | null;
  kind: DiagramNodeKind;
}

export interface DiagramEdgeSpec {
  from: string;
  to: string;
  label: string | null;
  dashed: boolean;
}

export interface DiagramSpec {
  title: string | null;
  direction: "down" | "right";
  nodes: DiagramNodeSpec[];
  edges: DiagramEdgeSpec[];
}

export function parseDiagram(input: object): DiagramSpec | null {
  const seen = new Set<string>();
  const nodes: DiagramNodeSpec[] = [];
  for (const node of records(input, "nodes")) {
    const id = text(node, "id");
    if (id === null || seen.has(id)) {
      continue;
    }
    seen.add(id);
    nodes.push({
      id,
      label: text(node, "label") ?? id,
      detail: text(node, "detail"),
      ref: ref(node, "ref"),
      group: text(node, "group"),
      kind:
        oneOf(text(node, "kind"), ["entry", "store", "external", "step"]) ??
        "step",
    });
  }
  if (nodes.length === 0) {
    return null;
  }
  const edges: DiagramEdgeSpec[] = [];
  for (const edge of records(input, "edges")) {
    const from = text(edge, "from") ?? text(edge, "source");
    const to = text(edge, "to") ?? text(edge, "target");
    if (from === null || to === null || !seen.has(from) || !seen.has(to)) {
      continue;
    }
    edges.push({
      from,
      to,
      label: text(edge, "label"),
      dashed: flag(edge, "dashed"),
    });
  }
  return {
    title: text(input, "title"),
    direction: oneOf(text(input, "direction"), ["down", "right"]) ?? "down",
    nodes,
    edges,
  };
}
