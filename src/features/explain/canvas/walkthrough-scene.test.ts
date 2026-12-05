import { describe, expect, it } from "vitest";

import {
  type AtlasLayout,
  FILE_WIDTH,
  layoutAtlas,
  type Rect,
} from "./atlas-layout";
import {
  cameraPadding,
  expectedZoom,
  framedBounds,
} from "./use-walkthrough-camera";
import {
  marksInside,
  mergedMarks,
  placeParts,
  READABLE_ZOOM,
  stopBounds,
  stopParts,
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

const many = (folder: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${folder}/f${index}.ts`);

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

function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/** File cells and folder name strips: what a part must leave readable. */
function readableBoxes(atlas: AtlasLayout): Rect[] {
  return [...atlas.boxes.values()].flatMap((box) => {
    if (box.kind === "root") {
      return [];
    }
    return box.kind === "folder"
      ? [{ x: box.x, y: box.y, width: box.width, height: box.header }]
      : [box];
  });
}

describe("placeParts", () => {
  it("puts each part near the box it lives in, clear of every file and folder name", () => {
    const parts = placeParts(layout, spec);
    const queue = layout.boxes.get("src/save/queue.ts");
    const enqueue = parts.get("enqueue")?.rect;
    const flush = parts.get("flush")?.rect;
    if (queue === undefined || enqueue === undefined || flush === undefined) {
      throw new Error("missing box or part");
    }

    for (const { rect } of parts.values()) {
      expect(readableBoxes(layout).some((box) => overlaps(box, rect))).toBe(
        false
      );
    }
    const reach = 3 * FILE_WIDTH;
    expect(Math.abs(enqueue.x - queue.x)).toBeLessThan(reach);
    expect(Math.abs(enqueue.y - queue.y)).toBeLessThan(reach);
    // Parts of one box keep their diagram order, top to bottom.
    expect(flush.y).toBeGreaterThan(enqueue.y + enqueue.height);
  });

  it("never stacks one part on another, even when they live side by side", () => {
    const crowded = layoutAtlas({
      files: many("src", 12).map((path) => ({ path, bytes: 1 })),
      collapsed: [],
    });
    const next = walkthrough(
      { walkthrough: "Twelve neighbours" },
      ...many("src", 6).map((path, index) => ({
        node: `p${index}`,
        in: path,
        label: `part ${index}`,
      }))
    );

    const rects = [...placeParts(crowded, next).values()].map(
      ({ rect }) => rect
    );

    expect(rects).toHaveLength(6);
    rects.forEach((rect, index) => {
      expect(
        rects.slice(index + 1).some((other) => overlaps(rect, other))
      ).toBe(false);
      expect(readableBoxes(crowded).some((box) => overlaps(box, rect))).toBe(
        false
      );
    });
  });

  it("gives the same places for the same stop", () => {
    const look = { shown: ["write"], focus: ["write"], scale: 2 };
    expect(placeParts(layout, spec, look)).toEqual(
      placeParts(layout, spec, look)
    );
  });

  it("draws only the parts it is asked for, enlarged by the scale", () => {
    const one = placeParts(layout, spec, { shown: ["write"] }).get("write");
    const big = placeParts(layout, spec, { shown: ["write"], scale: 3 });

    expect([...big.keys()]).toEqual(["write"]);
    expect(big.get("write")?.scale).toBe(3);
    expect(big.get("write")?.rect.width).toBeCloseTo(
      (one?.rect.width ?? 0) * 3
    );
  });
});

describe("stopParts", () => {
  const far = layoutAtlas({
    files: [
      ...many("aa", 400),
      "aa/front.tsx",
      ...many("zz", 400),
      "zz/back.rs",
    ].map((path) => ({ path, bytes: 1 })),
    collapsed: [],
  });
  const across = walkthrough(
    { walkthrough: "Front to back" },
    { node: "send", in: "aa/front.tsx", label: "send()" },
    { node: "handle", in: "zz/back.rs", label: "handle()" },
    { edge: ["send", "handle"] },
    { stop: "The front calls the back", focus: ["send", "handle"] }
  );
  const stop = across.stops[0];
  const pane = { width: 1280, height: 800 };

  it("enlarges parts until they read at the zoom a wide stop lands at", () => {
    const parts = stopParts(far, across, stop, ["send", "handle"], pane);
    const scale = parts.get("send")?.scale ?? 0;
    const zoom = expectedZoom(stopBounds(far, parts, stop), pane);

    expect(scale).toBeGreaterThan(1);
    expect(scale * zoom).toBeGreaterThanOrEqual(READABLE_ZOOM * 0.95);
  });

  it("leaves parts at their own size when the pane is not measured yet", () => {
    const parts = stopParts(far, across, stop, ["send", "handle"], {
      width: 0,
      height: 0,
    });
    expect(parts.get("send")?.scale).toBe(1);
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
    if (write === undefined || writer === undefined) {
      throw new Error("missing part or file");
    }
    const left = Math.min(write.x, writer.x);
    const top = Math.min(write.y, writer.y);
    expect(stopBounds(layout, parts, spec.stops[2])).toEqual({
      x: left,
      y: top,
      width: Math.max(write.x + write.width, writer.x + writer.width) - left,
      height: Math.max(write.y + write.height, writer.y + writer.height) - top,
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

  it("also keeps the focus clear of the breadcrumb and the minimap", () => {
    const chrome = {
      trail: { width: 460, height: 40 },
      minimap: { width: 168, height: 112 },
    };

    // A short card: one bottom strip clears both corners.
    expect(
      cameraPadding(
        { width: 1280, height: 800 },
        { width: 448, height: 200 },
        chrome
      )
    ).toEqual({ top: "80px", right: "24px", bottom: "240px", left: "24px" });
    // A tall card goes to the left; the minimap then takes a strip on the right.
    expect(
      cameraPadding(
        { width: 1600, height: 600 },
        { width: 448, height: 500 },
        chrome
      )
    ).toEqual({ top: "80px", right: "208px", bottom: "24px", left: "488px" });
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
