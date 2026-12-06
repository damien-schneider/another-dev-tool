import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ReviewStage } from "@/lib/review-ipc-types";

import {
  emitDelta,
  emitDone,
  emitTextPart,
  mocks,
  PROJECT,
  resetMocks,
  said,
} from "../../use-explain-session.harness";
import { ExplainView } from "../../view/explain-view";
import {
  CART,
  CHECKOUT,
  emitProgress,
  HEAD,
  KEY,
  LINK,
  resetReviewMocks,
  reviewMocks,
  snapshotAt,
} from "./review-view.harness";

vi.mock(
  "@/lib/events",
  async () => (await import("./review-view.harness")).reviewEventsModule
);
vi.mock(
  "@/lib/ipc",
  async () => (await import("./review-view.harness")).reviewIpcModule
);

const REVIEW_STORAGE_KEY = "another-dev-tool.explain-review";
const FIRST_ADDED = /^Added line 1: /;
const SECOND_ADDED = /^Added line 2: /;
const WALKTHROUGH = [
  "Tax now comes from the cart.",
  "",
  "```walkthrough",
  '{"walkthrough": "Tax moves into the cart"}',
  '{"stop": "The cart now charges tax itself", "say": "The old tax file is gone.", "focus": ["src/cart.ts", "src/old-tax.ts"], "mark": {"src/cart.ts": "new"}}',
  "```",
].join("\n");

beforeEach(() => {
  resetMocks();
  resetReviewMocks();
});

afterEach(() => {
  window.localStorage.clear();
});

function renderExplain() {
  render(
    <ExplainView
      favoritePaths={new Set()}
      onToggleFavorite={vi.fn()}
      projects={[]}
    />
  );
}

function openReview(stage: ReviewStage = "ready") {
  resetReviewMocks(stage);
  window.localStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify(KEY));
  renderExplain();
}

const composer = () =>
  screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "Ask about this pull request",
  });

const updateButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Update" });

describe("Reviewing a pull request in Explain", () => {
  it("opens the pull request a message links to instead of asking about it", async () => {
    window.localStorage.setItem("another-dev-tool.explain-project", PROJECT);
    renderExplain();
    const box = await screen.findByRole("textbox", {
      name: "Ask about this project",
    });

    fireEvent.change(box, { target: { value: LINK } });
    fireEvent.keyDown(box, { key: "Enter" });

    await waitFor(() =>
      expect(reviewMocks.reviewOpen).toHaveBeenCalledWith(KEY)
    );
    expect(await screen.findByText("Charge tax at checkout")).toBeTruthy();
    expect(mocks.explainSend).not.toHaveBeenCalled();
  });

  it("shows the diff while the code is still checked out, and lets questions in once it is ready", async () => {
    openReview("checkingOut");

    await screen.findByRole("button", { name: SECOND_ADDED });
    expect(composer().disabled).toBe(true);

    reviewMocks.reviewGet.mockResolvedValue(snapshotAt("ready"));
    act(() => emitProgress("ready"));

    await waitFor(() => expect(composer().disabled).toBe(false));
  });

  it("asks about the selected lines and sends them with the question", async () => {
    openReview();
    const first = await screen.findByRole("button", { name: FIRST_ADDED });

    fireEvent.keyDown(first, { key: "Enter" });
    fireEvent.keyDown(first, { key: "ArrowDown", shiftKey: true });
    await screen.findByRole("button", { name: "Remove cart.ts · Lines 1–2" });
    fireEvent.change(composer(), { target: { value: "Why a constant?" } });
    fireEvent.keyDown(composer(), { key: "Enter" });

    await waitFor(() =>
      expect(mocks.explainSend).toHaveBeenCalledWith(
        expect.objectContaining({
          project: CHECKOUT,
          text: "Why a constant?",
          selections: [
            {
              path: "src/cart.ts",
              head: HEAD,
              lines: [
                { kind: "add", new: 1, text: "const total = 2;" },
                { kind: "add", new: 2, text: "const tax = 0.2;" },
              ],
            },
          ],
        })
      )
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Remove cart.ts · Lines 1–2" })
      ).toBeNull()
    );
  });

  it("offers the pull request's new commits, but not while an answer is being written", async () => {
    reviewMocks.reviewCheck.mockResolvedValue({
      pull: snapshotAt("ready").pull,
      headChanged: true,
      newCommits: 2,
      baseChanged: false,
      offline: false,
    });
    window.localStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify(KEY));
    renderExplain();
    await screen.findByText("2 new commits");

    fireEvent.click(
      await screen.findByRole("button", { name: "Explain the change" })
    );

    await waitFor(() => expect(updateButton().disabled).toBe(true));
    act(() => {
      emitTextPart();
      emitDelta("It charges tax.");
      emitDone();
    });
    await waitFor(() => expect(updateButton().disabled).toBe(false));
    fireEvent.click(updateButton());
    await waitFor(() =>
      expect(reviewMocks.reviewUpdate).toHaveBeenCalledWith(5)
    );
  });

  it("plays a walkthrough over the diff with the pull request's own file statuses, and goes back to the diff", async () => {
    resetReviewMocks();
    reviewMocks.reviewChanges.mockResolvedValue([
      CART,
      { ...CART, path: "src/old-tax.ts", status: "deleted" },
    ]);
    mocks.explainAtlas.mockResolvedValue({
      files: [{ path: "src/cart.ts", bytes: 60 }],
      collapsed: [],
    });
    mocks.explainConversation.mockResolvedValue([
      said(1, "you", "Explain this pull request."),
      said(2, "agent", WALKTHROUGH),
    ]);
    window.localStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify(KEY));
    renderExplain();
    await screen.findByRole("button", { name: SECOND_ADDED });
    fireEvent.click(
      await screen.findByRole("button", { name: "Explain the change" })
    );
    await waitFor(() => expect(mocks.explainSend).toHaveBeenCalled());
    act(() => {
      emitTextPart();
      emitDelta(WALKTHROUGH);
      emitDone();
    });

    fireEvent.click(await screen.findByRole("button", { name: "Play on map" }));

    const map = await screen.findByRole("region", {
      name: "Walkthrough on the map",
    });
    expect(mocks.explainAtlas).toHaveBeenCalledWith(CHECKOUT);
    expect(within(map).getByText("Changed")).toBeTruthy();
    expect(within(map).getByText("Removed")).toBeTruthy();
    expect(within(map).queryByText("New")).toBeNull();
    // The diff stays underneath, out of reach, so going back finds it as it was.
    expect(
      screen.getByRole("button", { name: SECOND_ADDED }).closest("[inert]")
    ).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Back to diff" }));

    expect(
      screen.queryByRole("region", { name: "Walkthrough on the map" })
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: SECOND_ADDED }).closest("[inert]")
    ).toBeNull();
  });
});
