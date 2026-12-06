import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Atlas } from "@/lib/explain-ipc-types";
import type * as Ipc from "@/lib/ipc";
import { IpcError } from "@/lib/ipc";
import { ExplainSurfaceContext } from "../explain-surface";
import { WalkthroughMap } from "./walkthrough-map";

const atlas: Atlas = {
  files: ["src/a.ts", "src/b.ts"].map((path) => ({ path, bytes: 1 })),
  collapsed: [],
};

const { explainAtlas } = vi.hoisted(() => ({
  explainAtlas: vi.fn<(project: string) => Promise<Atlas>>(),
}));

vi.mock("@/lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof Ipc>()),
  explainAtlas,
}));

beforeEach(() => {
  explainAtlas.mockReset();
  explainAtlas.mockResolvedValue(atlas);
});

const lines = (...objects: object[]) =>
  objects.map((object) => JSON.stringify(object)).join("\n");

const first = lines(
  { walkthrough: "First" },
  { stop: "A starts it", focus: ["src/a.ts"] },
  { stop: "B ends it", focus: ["src/b.ts"] }
);
const second = lines(
  { walkthrough: "Second" },
  { stop: "B comes first now", focus: ["src/b.ts"] },
  { stop: "A comes last now", focus: ["src/a.ts"] }
);

function renderMap(source: string) {
  const map = (each: string) => (
    <ExplainSurfaceContext
      value={{
        project: "/repo",
        openRef: vi.fn(),
        ask: null,
        openWalkthrough: vi.fn(),
      }}
    >
      <WalkthroughMap onClose={vi.fn()} project="/repo" source={each} />
    </ExplainSurfaceContext>
  );
  const view = render(map(source));
  return { ...view, play: (next: string) => view.rerender(map(next)) };
}

describe("WalkthroughMap", () => {
  it("starts a newly played walkthrough at its first stop", async () => {
    const { play } = renderMap(first);
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "B ends it" })).toBeTruthy();

    play(second);

    expect(
      await screen.findByRole("heading", { name: "B comes first now" })
    ).toBeTruthy();
    expect(screen.getByText("1 of 2")).toBeTruthy();
  });

  it("says why a folder can't be mapped, without a retry that can't help", async () => {
    explainAtlas.mockRejectedValue(
      new IpcError({
        code: "not_found",
        message:
          "This folder isn't a git repository, so there is no map of it.",
      })
    );

    renderMap(first);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "isn't a git repository"
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("offers a retry when reading the files failed for another reason", async () => {
    explainAtlas.mockRejectedValueOnce(
      new IpcError({ code: "internal", message: "git crashed" })
    );

    renderMap(first);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("heading", { name: "A starts it" })
    ).toBeTruthy();
  });
});
