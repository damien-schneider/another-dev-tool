import { describe, expect, it } from "vitest";

import { layoutAtlas } from "./atlas-layout";
import { MAX_REGIONS, visibleRegions, zoomBucket } from "./atlas-view";
import { syntheticPaths } from "./fixtures/synthetic-paths";

function layoutOf(paths: readonly string[]) {
  return layoutAtlas({
    files: paths.map((path) => ({ path, bytes: 1 })),
    collapsed: [],
  });
}

const shownPaths = (regions: ReturnType<typeof visibleRegions>) =>
  regions.map(({ box }) => box.path);

describe("visibleRegions", () => {
  it("never returns more than the cap, even fully zoomed in on a huge repo", () => {
    const layout = layoutOf(syntheticPaths(50_000));

    const regions = visibleRegions(layout, layout.root, 1.5, []);

    expect(regions.length).toBeLessThanOrEqual(MAX_REGIONS);
    expect(regions.length).toBeGreaterThan(100);
  });

  it("keeps the focus when the overview alone would fill the cap", () => {
    const layout = layoutOf([
      ...Array.from({ length: MAX_REGIONS + 500 }, (_, i) => `a/f${i}.ts`),
      "z/target.ts",
    ]);

    const regions = visibleRegions(layout, layout.root, 0.02, ["z/target.ts"]);

    expect(regions.length).toBeLessThanOrEqual(MAX_REGIONS);
    expect(shownPaths(regions)).toEqual(
      expect.arrayContaining(["", "z", "z/target.ts"])
    );
  });

  it("leaves out boxes outside the viewport", () => {
    const layout = layoutOf([
      ...Array.from({ length: 6 }, (_, i) => `left/deep/f${i}.ts`),
      ...Array.from({ length: 6 }, (_, i) => `right/deep/f${i}.ts`),
    ]);
    const left = layout.boxes.get("left");
    if (left === undefined) {
      throw new Error("no left box");
    }

    const shown = shownPaths(visibleRegions(layout, left, 1.5, []));

    expect(shown).toContain("left/deep/f0.ts");
    expect(shown.some((path) => path.startsWith("right"))).toBe(false);
  });

  it("always shows the focus with its ancestors and children, parents first", () => {
    const layout = layoutOf([
      "far/away/inside/target/a.ts",
      "far/away/inside/target/b.ts",
      ...Array.from({ length: 30 }, (_, i) => `near/f${i}.ts`),
    ]);
    const near = layout.boxes.get("near");
    if (near === undefined) {
      throw new Error("no near box");
    }

    const shown = shownPaths(
      visibleRegions(layout, near, 0.02, ["far/away/inside/target"])
    );

    const chain = [
      "",
      "far",
      "far/away",
      "far/away/inside",
      "far/away/inside/target",
      "far/away/inside/target/a.ts",
    ];
    const positions = chain.map((path) => shown.indexOf(path));
    expect(positions.every((at) => at !== -1)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("shows a focused file's siblings, so its folder never looks empty", () => {
    const layout = layoutOf([
      "src/agent/run_slot.rs",
      "src/agent/mod.rs",
      "src/agent/cli.rs",
      ...Array.from({ length: 30 }, (_, i) => `near/f${i}.ts`),
    ]);
    const near = layout.boxes.get("near");
    if (near === undefined) {
      throw new Error("no near box");
    }

    const shown = shownPaths(
      visibleRegions(layout, near, 0.02, ["src/agent/run_slot.rs"])
    );

    expect(shown).toEqual(
      expect.arrayContaining(["src/agent/mod.rs", "src/agent/cli.rs"])
    );
  });

  it("marks a folder open only when its children are shown", () => {
    const layout = layoutOf(["src/a/x.ts", "src/a/y.ts", "src/b.ts"]);

    const far = visibleRegions(layout, layout.root, 0.02, []);
    const near = visibleRegions(layout, layout.root, 1.5, []);
    const open = (regions: typeof far, path: string) =>
      regions.find(({ box }) => box.path === path)?.open;

    expect(open(far, "src/a")).toBe(false);
    expect(shownPaths(far)).not.toContain("src/a/x.ts");
    expect(open(near, "src/a")).toBe(true);
  });
});

describe("zoomBucket", () => {
  it("rounds down to the nearest bucket and clamps at both ends", () => {
    expect([0.001, 0.02, 0.3, 0.8, 1, 4].map(zoomBucket)).toEqual([
      0.02, 0.02, 0.2, 0.8, 0.8, 1.5,
    ]);
  });
});
