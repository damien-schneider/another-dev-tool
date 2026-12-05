import { describe, expect, it } from "vitest";

import type { ChangedFile, FileStatus } from "@/lib/review-ipc-types";
import { CART } from "./review-view.harness";
import { reviewMarks } from "./use-review-canvas";

const file = (path: string, status: FileStatus): ChangedFile => ({
  ...CART,
  path,
  status,
});

describe("reviewMarks", () => {
  it("marks each changed file from its status, and brings deleted files back as ghosts", () => {
    const { changes, ghosts } = reviewMarks([
      file("a.ts", "added"),
      file("b.ts", "copied"),
      file("c.ts", "modified"),
      file("d.ts", "renamed"),
      file("e.ts", "typeChanged"),
      file("f.ts", "deleted"),
    ]);

    expect(Object.fromEntries(changes)).toEqual({
      "a.ts": "new",
      "b.ts": "new",
      "c.ts": "changed",
      "d.ts": "changed",
      "e.ts": "changed",
      "f.ts": "removed",
    });
    expect(ghosts).toEqual(["f.ts"]);
  });

  it("marks nothing before the file list loads", () => {
    const { changes, ghosts } = reviewMarks(null);

    expect(changes.size).toBe(0);
    expect(ghosts).toEqual([]);
  });
});
