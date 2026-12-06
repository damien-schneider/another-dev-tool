import { describe, expect, it } from "vitest";

import atlasPaths from "./fixtures/atlas-paths.txt?raw";
import t1 from "./fixtures/t1.md?raw";
import t2 from "./fixtures/t2.md?raw";
import {
  MAX_EDGES,
  MAX_NODES,
  MAX_STOPS,
  parseWalkthrough,
  resolveTargets,
  type WalkthroughSpec,
  withFolders,
} from "./walkthrough-spec";

const FENCE = /```walkthrough\n([\s\S]*?)```/;

function fenced(answer: string): string {
  const body = FENCE.exec(answer)?.[1];
  if (body === undefined) {
    throw new Error("The fixture has no walkthrough fence");
  }
  return body;
}

function parsed(source: string): WalkthroughSpec {
  const spec = parseWalkthrough(source);
  if (spec === null) {
    throw new Error("The walkthrough did not parse");
  }
  return spec;
}

const lines = (...entries: object[]) =>
  entries.map((entry) => JSON.stringify(entry)).join("\n");

const repo = withFolders(atlasPaths.split("\n").filter(Boolean));

describe("parseWalkthrough on real model answers", () => {
  it.each([
    ["t1", t1],
    ["t2", t2],
  ])("reads all five stops of %s and every target resolves", (_, answer) => {
    const spec = parsed(fenced(answer));

    const resolved = resolveTargets(spec, repo);

    expect(spec.stops).toHaveLength(5);
    expect(resolved.nodes).toHaveLength(spec.nodes.length);
    expect(resolved.edges).toHaveLength(spec.edges.length);
    resolved.stops.forEach((stop, index) => {
      expect(stop.focus).toEqual(spec.stops[index]?.focus);
      expect(stop.marks).toEqual(spec.stops[index]?.marks);
    });
  });

  it("keeps each stop's visual when it parses", () => {
    const spec = parsed(fenced(t2));

    expect(spec.stops.map((stop) => stop.show?.kind ?? null)).toEqual([
      null,
      "excerpt",
      "excerpt",
      "sequence",
      "excerpt",
    ]);
  });
});

describe("parseWalkthrough while streaming", () => {
  const header = { walkthrough: "Saving goes through one queue" };
  const stop = { stop: "The button only enqueues", focus: ["src/save.ts"] };

  it("ignores a last line that has not finished arriving", () => {
    const source = `${lines(header, stop)}\n{"stop": "The queue writes one file at a ti`;

    expect(parsed(source).stops).toHaveLength(1);
  });

  it("drops lines that are not one JSON object and keeps the rest", () => {
    const source = [
      JSON.stringify(header),
      '{"stop": oops}',
      "[1, 2]",
      "plain words",
      JSON.stringify(stop),
    ].join("\n");

    const spec = parsed(source);

    expect(spec.headline).toBe("Saving goes through one queue");
    expect(spec.stops.map(({ headline }) => headline)).toEqual([
      "The button only enqueues",
    ]);
  });

  it("has nothing to show before a header or a stop", () => {
    expect(parseWalkthrough(lines({ node: "a", in: "src" }))).toBeNull();
    expect(parseWalkthrough("")).toBeNull();
  });
});

describe("parseWalkthrough limits", () => {
  it("keeps the first ten nodes, twelve edges and ten stops", () => {
    const many = (count: number, entry: (index: number) => object) =>
      Array.from({ length: count }, (_, index) => entry(index));
    const source = lines(
      { walkthrough: "Big" },
      ...many(14, (i) => ({ node: `n${i}`, in: "src" })),
      ...many(15, (i) => ({ edge: [`n${i}`, "src"] })),
      ...many(13, (i) => ({ stop: `Stop ${i}` }))
    );

    const spec = parsed(source);

    expect(spec.nodes).toHaveLength(MAX_NODES);
    expect(spec.edges).toHaveLength(MAX_EDGES);
    expect(spec.stops).toHaveLength(MAX_STOPS);
    expect(spec.stops.at(-1)?.headline).toBe("Stop 9");
  });

  it("drops a visual that does not parse or is not allowed, and keeps the stop", () => {
    const spec = parsed(
      lines(
        { stop: "Broken excerpt", show: { excerpt: { note: "no ref" } } },
        { stop: "Diagram", show: { diagram: { nodes: [{ id: "a" }] } } },
        {
          stop: "Good",
          show: { compare: { rows: [{ case: "x", before: "1", after: "2" }] } },
        }
      )
    );

    expect(spec.stops.map((stop) => stop.show?.kind ?? null)).toEqual([
      null,
      null,
      "compare",
    ]);
  });

  it("keeps only the marks new, changed and removed", () => {
    const spec = parsed(
      lines({
        stop: "Marks",
        mark: {
          "a.ts": "new",
          "b.ts": "context",
          "c.ts": "REMOVED",
          "d.ts": 3,
        },
      })
    );

    expect(spec.stops[0]?.marks).toEqual(
      new Map([
        ["a.ts", "new"],
        ["c.ts", "removed"],
      ])
    );
  });
});

describe("resolveTargets", () => {
  const paths = withFolders([
    "src/a/parser.ts",
    "src/b/view.ts",
    "lib/view.ts",
  ]);

  it("resolves exact and shortened paths, and drops what it cannot place", () => {
    const spec = parsed(
      lines(
        { node: "n1", in: "parser.ts", label: "parse()" },
        { node: "lost", in: "nowhere.ts" },
        { edge: ["n1", "src/b"] },
        { edge: ["lost", "src/b"] },
        {
          stop: "Where parsing happens",
          focus: [
            "n1",
            "parser.ts",
            "view.ts",
            "missing.ts",
            "./src/a/",
            "lost",
          ],
          mark: { "parser.ts": "changed", "missing.ts": "new" },
        },
        { stop: "Nothing here survives", focus: ["missing.ts"] }
      )
    );

    const resolved = resolveTargets(spec, paths);

    expect(resolved.nodes.map(({ id, in: inside }) => [id, inside])).toEqual([
      ["n1", "src/a/parser.ts"],
    ]);
    expect(resolved.edges.map(({ from, to }) => [from, to])).toEqual([
      ["n1", "src/b"],
    ]);
    expect(resolved.stops[0]?.focus).toEqual([
      "n1",
      "src/a/parser.ts",
      "src/a",
    ]);
    expect(resolved.stops[0]?.marks).toEqual(
      new Map([["src/a/parser.ts", "changed"]])
    );
    expect(resolved.stops[1]).toMatchObject({
      headline: "Nothing here survives",
      focus: [],
    });
  });

  it("lists every folder above a file", () => {
    expect(withFolders(["a/b/c.ts", "d.ts"])).toEqual(
      new Set(["a", "a/b", "a/b/c.ts", "d.ts"])
    );
  });
});
