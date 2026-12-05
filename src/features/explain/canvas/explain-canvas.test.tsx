import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Atlas } from "@/lib/explain-ipc-types";
import { ExplainSurfaceContext } from "../explain-surface";
import { ExplainCanvas } from "./explain-canvas";
import { parseWalkthrough, type WalkthroughSpec } from "./walkthrough-spec";

const atlas: Atlas = {
  files: [
    "src/save/queue.ts",
    "src/save/writer.ts",
    "src/app.tsx",
    "README.md",
  ].map((path) => ({ path, bytes: 1 })),
  collapsed: [],
};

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
  {
    stop: "The queue owns timing",
    say: "Every save waits 500 ms in the queue.",
    focus: ["src/save/queue.ts"],
    mark: { "src/save/queue.ts": "new" },
  },
  { stop: "The app only enqueues", focus: ["src/app.tsx"] }
);

const regionAt = (container: HTMLElement, path: string) =>
  container.querySelector<HTMLElement>(`[data-path="${path}"]`);

describe("ExplainCanvas", () => {
  it("draws the repository's regions from the atlas", () => {
    const { container } = render(
      <ExplainCanvas atlas={atlas} walkthrough={spec} />
    );

    expect(screen.getByLabelText("Map of the repository")).toBeTruthy();
    expect(regionAt(container, "src")?.dataset.kind).toBe("folder");
    expect(regionAt(container, "src/save/queue.ts")?.dataset.kind).toBe("file");
  });

  it("opens on the first stop, with its claim and text", () => {
    render(<ExplainCanvas atlas={atlas} walkthrough={spec} />);
    const card = screen.getByRole("region", { name: "Walkthrough stop" });

    expect(
      within(card).getByRole("heading", { name: "The queue owns timing" })
    ).toBeTruthy();
    expect(
      within(card).getByText("Every save waits 500 ms in the queue.")
    ).toBeTruthy();
    expect(within(card).getByText("1 of 2")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Back" })).toHaveProperty(
      "disabled",
      true
    );
  });

  it("marks the stop's targets with a text badge, not colour alone", () => {
    const { container } = render(
      <ExplainCanvas atlas={atlas} walkthrough={spec} />
    );

    expect(
      within(regionAt(container, "src/save/queue.ts") as HTMLElement).getByText(
        "New"
      )
    ).toBeTruthy();
  });

  it("lets the app's change list win over the model's marks", () => {
    const { container } = render(
      <ExplainCanvas
        atlas={atlas}
        changes={new Map([["src/save/queue.ts", "changed"]])}
        walkthrough={spec}
      />
    );

    const queue = regionAt(container, "src/save/queue.ts") as HTMLElement;
    expect(within(queue).getByText("Changed")).toBeTruthy();
    expect(within(queue).queryByText("New")).toBeNull();
  });

  it("draws deleted files where they used to be", () => {
    const { container } = render(
      <ExplainCanvas
        atlas={atlas}
        changes={new Map([["src/save/legacy.ts", "removed"]])}
        ghosts={["src/save/legacy.ts"]}
        walkthrough={walkthrough(
          { walkthrough: "The legacy writer is gone" },
          { stop: "Nothing calls the old writer", focus: ["src/save"] }
        )}
      />
    );

    const ghost = regionAt(container, "src/save/legacy.ts") as HTMLElement;
    expect(ghost.dataset.kind).toBe("ghost");
    expect(within(ghost).getByText("Removed")).toBeTruthy();
  });

  it("shows where the stop looks in the breadcrumb", () => {
    render(<ExplainCanvas atlas={atlas} walkthrough={spec} />);
    const trail = screen.getByRole("navigation", { name: "You are here" });

    expect(trail.textContent).toBe("Repositorysrcsavequeue.ts");
  });

  it("draws the stop's parts beside their files, with links to their code", () => {
    const openRef = vi.fn();
    const { container } = render(
      <ExplainSurfaceContext value={{ project: "/repo", openRef, ask: null }}>
        <ExplainCanvas
          atlas={atlas}
          walkthrough={walkthrough(
            { walkthrough: "Saving goes through one queue" },
            {
              node: "enqueue",
              in: "src/save/queue.ts",
              label: "enqueue()",
              ref: "src/save/queue.ts:4-9",
            },
            { edge: ["src/app.tsx", "enqueue"], label: "on save" },
            {
              stop: "The app hands every save to the queue",
              focus: ["enqueue"],
            }
          )}
        />
      </ExplainSurfaceContext>
    );

    const part = container.querySelector(
      '.react-flow__node[data-id="part:enqueue"]'
    );
    expect(part?.textContent).toContain("enqueue()");
    expect(
      container.querySelector('.react-flow__node[data-id="atlas:src/app.tsx"]')
    ).not.toBeNull();
  });

  it("frames the whole repository when a walkthrough has no stops", () => {
    render(
      <ExplainCanvas
        atlas={atlas}
        walkthrough={walkthrough({ walkthrough: "Empty" })}
      />
    );

    expect(screen.getByText("This walkthrough has no stops yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });
});
