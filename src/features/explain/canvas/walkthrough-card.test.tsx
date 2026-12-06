import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ExplainBlock } from "../blocks/explain-block";
import { ExplainSurfaceContext } from "../explain-surface";

const SOURCE = [
  '{"walkthrough": "Saving goes through one queue"}',
  '{"stop": "The editor hands every save to the queue", "say": "Typing never writes the file itself.", "focus": ["src/editor.tsx"]}',
  '{"stop": "The queue waits 500 ms before it writes", "say": "Fast typing becomes one write.", "focus": ["src/save/queue.ts"]}',
  '{"stop": "The writer replaces the file in one step", "say": "A crash leaves the old file whole.", "focus": ["src/save/writer.ts"]}',
].join("\n");

const PARTIAL_STOP = /The writer repl/;

function renderBlock(source: string, streaming: boolean) {
  const openWalkthrough = vi.fn();
  render(
    <ExplainSurfaceContext
      value={{ project: "/repo", openRef: vi.fn(), ask: null, openWalkthrough }}
    >
      <ExplainBlock kind="walkthrough" source={source} streaming={streaming} />
    </ExplainSurfaceContext>
  );
  return openWalkthrough;
}

const play = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Play on map" });

describe("WalkthroughCard", () => {
  it("reads every stop in order, as a transcript of the map", () => {
    renderBlock(SOURCE, false);

    expect(screen.getByText("Saving goes through one queue")).toBeTruthy();
    const stops = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(stops.map((stop) => stop.textContent)).toEqual([
      "The editor hands every save to the queueTyping never writes the file itself.",
      "The queue waits 500 ms before it writesFast typing becomes one write.",
      "The writer replaces the file in one stepA crash leaves the old file whole.",
    ]);
    expect(screen.getByText("3 stops")).toBeTruthy();
  });

  it("plays the whole walkthrough on the map", () => {
    const openWalkthrough = renderBlock(SOURCE, false);

    fireEvent.click(play());

    expect(openWalkthrough).toHaveBeenCalledWith(SOURCE);
  });

  it("shows only the stops whose line is complete while the answer streams, and waits to play", () => {
    const partial = `${SOURCE.split("\n").slice(0, 3).join("\n")}\n{"stop": "The writer repl`;
    renderBlock(partial, true);

    expect(
      within(screen.getByRole("list")).getAllByRole("listitem")
    ).toHaveLength(2);
    expect(screen.queryByText(PARTIAL_STOP)).toBeNull();
    expect(screen.getByText("2 stops so far…")).toBeTruthy();
    expect(play().disabled).toBe(true);
  });
});
