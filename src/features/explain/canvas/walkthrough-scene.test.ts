import { describe, expect, it } from "vitest";

import { GAP, layoutAtlas } from "./atlas-layout";
import { cameraPadding, framedBounds } from "./use-walkthrough-camera";
import {
  marksInside,
  mergedMarks,
  placeParts,
  stopBounds,
  stopScene,
  trailOf,
} from "./walkthrough-scene";
import { parseWalkthrough, type WalkthroughSpec } from "./walkthrough-spec";

const layout = layoutAtlas({
  files: [
    "src/save/queue.ts",
    "src/save/writer.ts",
    "src/app.tsx",
    "README.md",
  ].map((path) => ({ path, bytes: 1 })),
  collapsed: [],
});

function walkthrough(...lines: object[]): WalkthroughSpec {
  const spec = parseWalkthrough(
    lines.map((line) => JSON.stringify(line)).join("\n")
  );
  if (spec === null) {
    throw new Error("did not parse");
  }
  return spec;
}

const spec = walkthrough(
  { walkthrough: "Saving goes through one queue" },
  { node: "enqueue", in: "src/save/queue.ts", label: "enqueue()" },
  { node: "flush", in: "src/save/queue.ts", label: "flush()" },
  { node: "write", in: "src/save/writer.ts", label: "writeAtomic()" },
  { edge: ["enqueue", "flush"], label: "after 500 ms" },
  { edge: ["flush", "write"] },
  { edge: ["src/app.tsx", "enqueue"], label: "on save" },
  { stop: "The app only enqueues", focus: ["src/app.tsx"] },
  {
    stop: "The queue owns timing",
    focus: ["src/save"],
    mark: { "src/save/queue.ts": "new" },
  },
  { stop: "One write at a time", focus: ["write"] }
);

describe("placeParts", () => {
  it("puts each part beside the box it lives in, parts of one box together", () => {
    const parts = placeParts(layout, spec);
    const queue = layout.boxes.get("src/save/queue.ts");
    const enqueue = parts.get("enqueue")?.rect;
    const flush = parts.get("flush")?.rect;

    expect(queue).toBeDefined();
    expect(enqueue?.x).toBeGreaterThanOrEqual(
      (queue?.x ?? 0) + (queue?.width ?? 0) + GAP
    );
    expect(enqueue?.y).toBeGreaterThanOrEqual(queue?.y ?? 0);
    expect(flush?.y).toBeGreaterThan(
      (enqueue?.y ?? 0) + (enqueue?.height ?? 0)
    );
  });

  it("gives the same places whatever stop is current", () => {
    expect(placeParts(layout, spec)).toEqual(placeParts(layout, spec));
  });
});

describe("stopScene", () => {
  it("draws only the edges that touch the stop, the parts they end on, and those parts' homes", () => {
    expect(stopScene(spec, spec.stops[0])).toEqual({
      parts: ["enqueue"],
      edges: [{ from: "src/app.tsx", to: "enqueue", label: "on save" }],
      paths: ["src/app.tsx", "src/save/queue.ts"],
    });
  });

  it("counts parts that live under a focused folder as touching it", () => {
    const scene = stopScene(spec, spec.stops[1]);

    expect(scene.edges).toHaveLength(3);
    expect(new Set(scene.parts)).toEqual(
      new Set(["enqueue", "flush", "write"])
    );
    expect(new Set(scene.paths)).toEqual(
      new Set([
        "src/app.tsx",
        "src/save",
        "src/save/queue.ts",
        "src/save/writer.ts",
      ])
    );
  });

  it("draws nothing without a stop", () => {
    expect(stopScene(spec, undefined)).toEqual({
      parts: [],
      edges: [],
      paths: [],
    });
  });
});

describe("stopBounds", () => {
  it("frames the focus, or the whole atlas when there is none", () => {
    const parts = placeParts(layout, spec);
    const app = layout.boxes.get("src/app.tsx");

    expect(stopBounds(layout, parts, spec.stops[0])).toMatchObject({
      x: app?.x,
      y: app?.y,
      width: app?.width,
    });
    // A focused part frames with the file it lives in.
    const write = parts.get("write")?.rect;
    const writer = layout.boxes.get("src/save/writer.ts");
    expect(stopBounds(layout, parts, spec.stops[2])).toEqual({
      x: writer?.x,
      y: writer?.y,
      width: (write?.x ?? 0) + (write?.width ?? 0) - (writer?.x ?? 0),
      height: Math.max(write?.height ?? 0, writer?.height ?? 0),
    });
    expect(stopBounds(layout, parts, undefined)).toMatchObject({
      width: layout.root.width,
      height: layout.root.height,
    });
  });
});

describe("marks", () => {
  it("lets the app's change list win over the stop's marks", () => {
    const changes = new Map([["src/save/queue.ts", "changed" as const]]);

    expect(mergedMarks(changes, spec.stops[1])).toEqual(
      new Map([["src/save/queue.ts", "changed"]])
    );
    expect(mergedMarks(new Map(), spec.stops[1])).toEqual(
      new Map([["src/save/queue.ts", "new"]])
    );
  });

  it("counts marked paths in every folder above them", () => {
    const counts = marksInside(
      new Map([
        ["src/save/queue.ts", "changed"],
        ["src/app.tsx", "new"],
      ])
    );

    expect(counts).toEqual(
      new Map([
        ["src", 2],
        ["src/save", 1],
        ["", 2],
      ])
    );
  });
});

describe("trailOf", () => {
  it("walks from the root to the focused path, or to a part's box", () => {
    expect(trailOf(spec, spec.stops[1])).toEqual(["src", "src/save"]);
    expect(trailOf(spec, spec.stops[2])).toEqual([
      "src",
      "src/save",
      "src/save/writer.ts",
    ]);
    expect(trailOf(spec, undefined)).toEqual([]);
  });
});

describe("cameraPadding", () => {
  it("keeps the focus clear of the card on whichever side leaves more room", () => {
    const wide = cameraPadding(
      { width: 1200, height: 800 },
      { width: 448, height: 200 }
    );
    const narrow = cameraPadding(
      { width: 600, height: 800 },
      { width: 568, height: 220 }
    );

    expect(wide).toEqual({
      top: "24px",
      right: "24px",
      left: "24px",
      bottom: "240px",
    });
    expect(narrow).toEqual({
      top: "24px",
      right: "24px",
      left: "24px",
      bottom: "260px",
    });
    expect(
      cameraPadding({ width: 1600, height: 500 }, { width: 448, height: 400 })
    ).toEqual({ top: "24px", right: "24px", bottom: "24px", left: "488px" });
    expect(cameraPadding({ width: 800, height: 600 }, null)).toBe("24px");
  });
});

describe("framedBounds", () => {
  it("widens a small target around its centre so a stop never zooms in past 1.25", () => {
    expect(
      framedBounds(
        { x: 100, y: 100, width: 180, height: 44 },
        { width: 1000, height: 500 }
      )
    ).toEqual({ x: -210, y: -78, width: 800, height: 400 });
  });

  it("leaves a target that already needs a wide view alone", () => {
    const wide = { x: 0, y: 0, width: 5000, height: 3000 };

    expect(framedBounds(wide, { width: 1000, height: 500 })).toEqual(wide);
  });
});
