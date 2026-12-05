import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Atlas, SourceFile } from "@/lib/explain-ipc-types";
import type * as Ipc from "@/lib/ipc";
import { type ExplainSurface, ExplainSurfaceContext } from "../explain-surface";
import { ExplainCanvas, type ExplainCanvasProps } from "./explain-canvas";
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

const { readSource } = vi.hoisted(() => ({
  readSource: vi.fn<(project: string, path: string) => Promise<SourceFile>>(),
}));

vi.mock("@/lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof Ipc>()),
  explainReadSource: readSource,
}));

beforeEach(() => {
  readSource.mockResolvedValue({
    path: "src/save/queue.ts",
    text: "export const delay = 500;\nexport function enqueue() {}",
  });
});

function renderCanvas(
  props: Partial<ExplainCanvasProps> = {},
  surface: Partial<ExplainSurface> = {}
) {
  return render(
    <ExplainSurfaceContext
      value={{
        project: "/repo",
        openRef: vi.fn(),
        ask: null,
        openWalkthrough: vi.fn(),
        ...surface,
      }}
    >
      <ExplainCanvas atlas={atlas} walkthrough={spec} {...props} />
    </ExplainSurfaceContext>
  );
}

const regionAt = (container: HTMLElement, path: string) =>
  container.querySelector<HTMLElement>(`[data-path="${path}"]`);

describe("ExplainCanvas", () => {
  it("draws the repository's regions from the atlas", () => {
    const { container } = renderCanvas();

    expect(screen.getByLabelText("Map of the repository")).toBeTruthy();
    expect(regionAt(container, "src")?.dataset.kind).toBe("folder");
    expect(regionAt(container, "src/save/queue.ts")?.dataset.kind).toBe("file");
  });

  it("opens on the first stop, with its claim and text", () => {
    renderCanvas();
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
    const { container } = renderCanvas();

    expect(
      within(regionAt(container, "src/save/queue.ts") as HTMLElement).getByText(
        "New"
      )
    ).toBeTruthy();
  });

  it("lets the app's change list win over the model's marks", () => {
    const { container } = renderCanvas({
      changes: new Map([["src/save/queue.ts", "changed"]]),
    });

    const queue = regionAt(container, "src/save/queue.ts") as HTMLElement;
    expect(within(queue).getByText("Changed")).toBeTruthy();
    expect(within(queue).queryByText("New")).toBeNull();
  });

  it("draws deleted files where they used to be", () => {
    const { container } = renderCanvas({
      changes: new Map([["src/save/legacy.ts", "removed"]]),
      ghosts: ["src/save/legacy.ts"],
      walkthrough: walkthrough(
        { walkthrough: "The legacy writer is gone" },
        { stop: "Nothing calls the old writer", focus: ["src/save"] }
      ),
    });

    const ghost = regionAt(container, "src/save/legacy.ts") as HTMLElement;
    expect(ghost.dataset.kind).toBe("ghost");
    expect(within(ghost).getByText("Removed")).toBeTruthy();
  });

  it("shows where the stop looks in the breadcrumb", () => {
    renderCanvas();
    const trail = screen.getByRole("navigation", { name: "You are here" });

    expect(trail.textContent).toBe("Repositorysrcsavequeue.ts");
  });

  it("draws the stop's parts beside their files, with links to their code", () => {
    const { container } = renderCanvas({
      walkthrough: walkthrough(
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
      ),
    });

    const part = container.querySelector(
      '.react-flow__node[data-id="part:enqueue"]'
    );
    expect(part?.textContent).toContain("enqueue()");
    expect(
      container.querySelector('.react-flow__node[data-id="atlas:src/app.tsx"]')
    ).not.toBeNull();
    // The file the focused part lives in is ringed, the file it links from is not.
    const spotted = (path: string) =>
      container.querySelector(
        `.react-flow__node[data-id="atlas:${path}"] [data-slot="atlas-spot"]`
      );
    expect(spotted("src/save/queue.ts")).not.toBeNull();
    expect(spotted("src/app.tsx")).toBeNull();
  });

  it("frames the whole repository when a walkthrough has no stops", () => {
    renderCanvas({ walkthrough: walkthrough({ walkthrough: "Empty" }) });

    expect(screen.getByText("This walkthrough has no stops yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });
});

const tour = walkthrough(
  { walkthrough: "Saving goes through one queue" },
  {
    stop: "The queue owns timing",
    focus: ["src/save/queue.ts"],
    show: { excerpt: { ref: "src/save/queue.ts:1-2" } },
  },
  { stop: "The writer touches disk", focus: ["src/save/writer.ts"] },
  { stop: "The app only enqueues", focus: ["src/app.tsx"] }
);

// Hidden included: the modal code peek hides the map from assistive tech while it is open.
const card = () =>
  screen.getByRole("region", { name: "Walkthrough stop", hidden: true });
const headline = () =>
  within(card()).getByRole("heading", { level: 2, hidden: true }).textContent;

describe("moving through a walkthrough", () => {
  it("moves on with Next or the right arrow, and back with Back or the left arrow", () => {
    renderCanvas({ walkthrough: tour });

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(headline()).toBe("The writer touches disk");
    fireEvent.keyDown(card(), { key: "ArrowRight" });
    expect(headline()).toBe("The app only enqueues");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(headline()).toBe("The writer touches disk");
    fireEvent.keyDown(card(), { key: "ArrowLeft" });
    expect(headline()).toBe("The queue owns timing");
  });

  it("keeps the keys working when the focused control leaves with its stop", async () => {
    renderCanvas({ walkthrough: tour });
    const open = await within(card()).findByRole("button", { name: "Open" });
    open.focus();

    fireEvent.keyDown(open, { key: "ArrowRight" });
    expect(open.isConnected).toBe(false);
    expect(card().contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "ArrowRight",
    });
    expect(headline()).toBe("The app only enqueues");
  });

  it("hands the map over after the last stop, and Replay starts again", () => {
    renderCanvas({ walkthrough: tour });
    fireEvent.keyDown(card(), { key: "ArrowRight" });
    fireEvent.keyDown(card(), { key: "ArrowRight" });

    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Explore" }));
    const bar = screen.getByRole("region", { name: "Walkthrough" });
    expect(
      screen.queryByRole("region", { name: "Walkthrough stop" })
    ).toBeNull();

    fireEvent.click(within(bar).getByRole("button", { name: "Replay" }));
    expect(headline()).toBe("The queue owns timing");
  });

  it("announces each stop to screen readers", () => {
    renderCanvas();
    const status = within(
      screen.getByRole("region", { name: "Walkthrough on the map" })
    ).getByRole("status");

    expect(status.textContent).toBe("Stop 1 of 2: The queue owns timing");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(status.textContent).toBe("Stop 2 of 2: The app only enqueues");
  });

  it("moves focus to the card when the canvas opens", () => {
    renderCanvas({ walkthrough: tour });

    expect(document.activeElement).toBe(card());
  });

  it("opens code over the map and keeps the stop; Esc closes the code first, then the canvas", async () => {
    const openRef = vi.fn();
    const onClose = vi.fn();
    renderCanvas({ walkthrough: tour, onClose }, { openRef });

    fireEvent.click(
      await within(card()).findByRole("button", { name: "Open" })
    );
    const peek = await screen.findByRole("dialog", {
      name: "src/save/queue.ts:1-2",
    });
    expect(openRef).not.toHaveBeenCalled();
    expect(headline()).toBe("The queue owns timing");

    fireEvent.keyDown(peek, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(headline()).toBe("The queue owns timing");

    fireEvent.keyDown(card(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("ignores keys pressed outside the canvas", () => {
    const onClose = vi.fn();
    renderCanvas({ walkthrough: tour, onClose });

    for (const key of ["ArrowRight", "Escape", "f"]) {
      fireEvent.keyDown(document.body, { key });
      fireEvent.keyDown(window, { key });
    }
    expect(headline()).toBe("The queue owns timing");
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("exploring the map", () => {
  const select = (container: HTMLElement, path: string) =>
    fireEvent.click(
      container.querySelector(
        `.react-flow__node[data-id="atlas:${path}"]`
      ) as HTMLElement
    );

  it("asks about the area the reader selects", () => {
    const ask = vi.fn();
    const { container } = renderCanvas({ walkthrough: tour }, { ask });

    select(container, "src/save");
    const actions = screen.getByRole("toolbar", {
      name: "Actions for src/save",
    });
    fireEvent.click(
      within(actions).getByRole("button", { name: "Explain this" })
    );

    expect(ask).toHaveBeenCalledWith("Explain src/save");
  });

  it("clears the last stop's parts and follows the selection in the breadcrumb", () => {
    const { container } = renderCanvas({
      walkthrough: walkthrough(
        { walkthrough: "Saving goes through one queue" },
        { node: "enqueue", in: "src/save/queue.ts", label: "enqueue()" },
        { edge: ["src/app.tsx", "enqueue"], label: "on save" },
        { stop: "The app hands every save to the queue", focus: ["enqueue"] }
      ),
    });
    const trail = () =>
      screen.getByRole("navigation", { name: "You are here" }).textContent;
    const part = () =>
      container.querySelector('.react-flow__node[data-id="part:enqueue"]');
    expect(part()).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Explore" }));

    expect(part()).toBeNull();
    expect(container.querySelector(".react-flow__edge")).toBeNull();
    expect(trail()).toBe("Repository");

    select(container, "src/save");

    expect(trail()).toBe("Repositorysrcsave");
  });

  it("can't ask while an answer is running", () => {
    const { container } = renderCanvas({ walkthrough: tour }, { ask: null });

    select(container, "src/save");

    expect(screen.getByRole("button", { name: "Explain this" })).toHaveProperty(
      "disabled",
      true
    );
  });
});
