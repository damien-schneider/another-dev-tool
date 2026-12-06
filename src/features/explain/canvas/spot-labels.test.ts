import { describe, expect, it } from "vitest";
import type { Rect } from "./atlas-layout";
import { layoutAtlas } from "./atlas-layout";
import { placeSpotLabels } from "./spot-labels";

const layout = layoutAtlas({
  files: [
    "src/commands/agent.rs",
    "src/commands/agent_relay.rs",
    "src/commands/explain.rs",
    "src/commands/run_slot.rs",
    "src/lib.rs",
  ].map((path) => ({ path, bytes: 1 })),
  collapsed: [],
});

function boxes(...paths: string[]) {
  return paths.map((path) => {
    const box = layout.boxes.get(path);
    if (box === undefined) {
      throw new Error(`no box for ${path}`);
    }
    return box;
  });
}

const apart = (a: Rect, b: Rect) =>
  a.x + a.width <= b.x ||
  b.x + b.width <= a.x ||
  a.y + a.height <= b.y ||
  b.y + b.height <= a.y;

describe("placeSpotLabels", () => {
  it("puts a lone label right above its file", () => {
    const lib = boxes("src/lib.rs");
    const [label] = placeSpotLabels(lib, [10, 20, 0.1]);

    expect(label?.name).toBe("lib.rs");
    expect(label?.leader).toBeNull();
    expect((label?.rect.y ?? 0) + (label?.rect.height ?? 0)).toBeLessThan(
      20 + (lib[0]?.y ?? 0) * 0.1
    );
  });

  it("never prints two neighbours' names over each other", () => {
    const spotted = boxes(
      "src/commands/agent.rs",
      "src/commands/agent_relay.rs",
      "src/commands/explain.rs",
      "src/commands/run_slot.rs",
      "src/lib.rs"
    );
    const labels = placeSpotLabels(spotted, [0, 0, 0.1]);

    expect(new Set(labels.map(({ path }) => path))).toEqual(
      new Set(spotted.map(({ path }) => path))
    );
    for (const [index, label] of labels.entries()) {
      for (const other of labels.slice(index + 1)) {
        expect(apart(label.rect, other.rect)).toBe(true);
      }
    }
  });

  it("ties a lifted label to its file with a leader line", () => {
    const labels = placeSpotLabels(
      boxes(
        "src/commands/agent.rs",
        "src/commands/agent_relay.rs",
        "src/commands/explain.rs",
        "src/commands/run_slot.rs"
      ),
      [0, 0, 0.05]
    );
    const lifted = labels.filter(({ leader }) => leader !== null);

    expect(lifted.length).toBeGreaterThan(0);
    for (const { leader, rect } of lifted) {
      expect(leader?.x).toBeGreaterThanOrEqual(rect.x);
      expect(leader?.x).toBeLessThan(rect.x + rect.width);
    }
  });
});
