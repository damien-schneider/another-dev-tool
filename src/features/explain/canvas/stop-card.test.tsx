import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ExplainSurfaceContext } from "../explain-surface";
import { StopCard, type StopCardProps } from "./stop-card";
import type { WalkthroughStop } from "./walkthrough-spec";

const stop: WalkthroughStop = {
  headline: "Saves wait in one queue",
  say: "Each save waits 500 ms.",
  focus: [],
  marks: new Map(),
  show: {
    kind: "steps",
    spec: {
      title: null,
      steps: [
        { title: "Enqueue", detail: null, value: null, ref: null },
        { title: "Write", detail: null, value: null, ref: null },
      ],
    },
  },
};

function renderCard(props: Partial<StopCardProps> = {}) {
  const handlers = { onBack: vi.fn(), onNext: vi.fn(), onReplay: vi.fn() };
  render(
    <ExplainSurfaceContext
      value={{
        project: "/repo",
        openRef: vi.fn(),
        ask: null,
        openWalkthrough: vi.fn(),
      }}
    >
      <StopCard
        arrived
        count={3}
        exploring={false}
        index={0}
        ref={null}
        stop={stop}
        title="How saving works"
        {...handlers}
        {...props}
      />
    </ExplainSurfaceContext>
  );
  return handlers;
}

describe("StopCard", () => {
  it("shows the claim, its sentence and its one visual", () => {
    renderCard();
    const card = screen.getByRole("region", { name: "Walkthrough stop" });

    expect(
      within(card).getByRole("heading", { name: "Saves wait in one queue" })
    ).toBeTruthy();
    expect(within(card).getByText("Each save waits 500 ms.")).toBeTruthy();
    expect(within(card).getByText("Enqueue")).toBeTruthy();
    expect(within(card).getByText("1 of 3")).toBeTruthy();
  });

  it("can't go back from the first stop", () => {
    const { onBack, onNext } = renderCard();

    expect(screen.getByRole("button", { name: "Back" })).toHaveProperty(
      "disabled",
      true
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onNext).toHaveBeenCalledOnce();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("offers Explore instead of Next on the last stop", () => {
    const { onNext } = renderCard({ index: 2 });

    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Explore" }));
    expect(onNext).toHaveBeenCalledOnce();
  });

  it("folds into a bar with Replay while the reader explores", () => {
    const { onReplay } = renderCard({ exploring: true, index: 2 });

    expect(
      screen.queryByRole("region", { name: "Walkthrough stop" })
    ).toBeNull();
    const bar = screen.getByRole("region", { name: "Walkthrough" });
    fireEvent.click(within(bar).getByRole("button", { name: "Replay" }));
    expect(onReplay).toHaveBeenCalledOnce();
  });
});
