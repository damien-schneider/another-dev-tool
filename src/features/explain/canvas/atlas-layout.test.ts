import { describe, expect, it } from "vitest";

import type { Atlas } from "@/lib/explain-ipc-types";
import {
  type AtlasBox,
  type AtlasLayout,
  boundsOf,
  columnsFor,
  FILE_HEIGHT,
  FILE_WIDTH,
  layoutAtlas,
} from "./atlas-layout";
import { syntheticPaths } from "./fixtures/synthetic-paths";

function atlasOf(
  paths: readonly string[],
  collapsed: Atlas["collapsed"] = []
): Atlas {
  return { files: paths.map((path) => ({ path, bytes: 1 })), collapsed };
}

function box(layout: AtlasLayout, path: string): AtlasBox {
  const found = layout.boxes.get(path);
  if (found === undefined) {
    throw new Error(`No box for ${path}`);
  }
  return found;
}

const many = (folder: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${folder}/file-${index}.ts`);

/** Every box at or under `folder`. */
function boxesUnder(layout: AtlasLayout, folder: string): AtlasBox[] {
  return [...layout.boxes.values()].filter(
    ({ path }) => path === folder || path.startsWith(`${folder}/`)
  );
}

describe("layoutAtlas", () => {
  it("gives the same boxes for the same files, whatever their input order", () => {
    const paths = ["src/b.ts", "README.md", "src/a/x.ts", "docs/guide.md"];

    expect(layoutAtlas(atlasOf(paths))).toEqual(
      layoutAtlas(atlasOf([...paths].reverse()))
    );
  });

  it("puts folders first, then files, each by name", () => {
    const layout = layoutAtlas(
      atlasOf(["c.txt", "z/1.ts", "a.txt", "b/1.ts", "B.txt"])
    );

    expect(layout.root.children).toEqual(["b", "z", "B.txt", "a.txt", "c.txt"]);
    expect(layout.root.depth).toBe(0);
    expect(box(layout, "b/1.ts")).toMatchObject({ depth: 2, parent: "b" });
  });

  it("draws every box inside its folder", () => {
    const layout = layoutAtlas(
      atlasOf([...many("src/core", 7), ...many("src/ui", 3), "README.md"])
    );

    for (const child of layout.boxes.values()) {
      if (child.parent === null) {
        continue;
      }
      const parent = box(layout, child.parent);
      expect(child.x).toBeGreaterThanOrEqual(parent.x);
      expect(child.y).toBeGreaterThanOrEqual(parent.y);
      expect(child.x + child.width).toBeLessThanOrEqual(
        parent.x + parent.width
      );
      expect(child.y + child.height).toBeLessThanOrEqual(
        parent.y + parent.height
      );
    }
  });

  it("keeps earlier folders in place when a later one grows", () => {
    const before = [...many("a", 3), ...many("b", 2), ...many("c", 1)];
    const old = layoutAtlas(atlasOf(before));

    const grownB = layoutAtlas(atlasOf([...before, "b/new.ts"]));
    const grownC = layoutAtlas(atlasOf([...before, ...many("c", 20)]));

    expect(boxesUnder(grownB, "a")).toEqual(boxesUnder(old, "a"));
    expect(boxesUnder(grownC, "a")).toEqual(boxesUnder(old, "a"));
    expect(boxesUnder(grownC, "b")).toEqual(boxesUnder(old, "b"));
  });

  it("lays out deleted files as ghosts and folded folders as one cell", () => {
    const layout = layoutAtlas(
      atlasOf(["src/kept.ts"], [{ dir: "vendor/lib", files: 12, bytes: 900 }]),
      ["src/old.ts", "src/kept.ts"]
    );

    expect(box(layout, "src/old.ts")).toMatchObject({
      kind: "ghost",
      width: FILE_WIDTH,
      height: FILE_HEIGHT,
    });
    expect(box(layout, "src/kept.ts").kind).toBe("file");
    expect(box(layout, "vendor/lib")).toMatchObject({
      kind: "collapsed",
      childCount: 12,
      width: FILE_WIDTH,
    });
    expect(box(layout, "src").childCount).toBe(2);
  });

  it("lays out fifty thousand files in under 300 ms", () => {
    const atlas = atlasOf(syntheticPaths(50_000));

    // Best of three, so a busy test worker measures the layout, not the scheduler.
    const runs = [1, 2, 3].map(() => {
      const start = performance.now();
      const layout = layoutAtlas(atlas);
      return { layout, elapsed: performance.now() - start };
    });

    expect(runs[0]?.layout.boxes.size).toBe(50_000 + 25 + 25 * 40 + 1);
    expect(Math.min(...runs.map(({ elapsed }) => elapsed))).toBeLessThan(300);
  });
});

describe("columnsFor", () => {
  it("changes only when a count crosses a bucket", () => {
    expect([1, 2, 4, 5, 9, 10, 16, 17, 36, 37, 400].map(columnsFor)).toEqual([
      1, 2, 2, 3, 3, 4, 4, 6, 6, 8, 8,
    ]);
  });
});

describe("boundsOf", () => {
  const layout = layoutAtlas(atlasOf(["src/a.ts", "src/b.ts", "docs/c.md"]));

  it("wraps every known target and overlay", () => {
    const a = box(layout, "src/a.ts");
    const overlay = { x: a.x - 50, y: a.y, width: 20, height: 20 };

    const bounds = boundsOf(
      layout,
      ["src/a.ts", "node", "missing"],
      new Map([["node", overlay]])
    );

    expect(bounds).toEqual({
      x: a.x - 50,
      y: a.y,
      width: a.width + 50,
      height: a.height,
    });
  });

  it("frames the whole atlas when no target is known", () => {
    const { x, y, width, height } = layout.root;

    expect(boundsOf(layout, ["missing"])).toEqual({ x, y, width, height });
  });
});
