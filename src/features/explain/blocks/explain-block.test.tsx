import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExplainSurfaceContext } from "../explain-surface";
import { ExplainBlock } from "./explain-block";

const mocks = vi.hoisted(() => ({
  explainReadSource: vi.fn(),
  openRef: vi.fn(),
  ask: vi.fn(),
  openWalkthrough: vi.fn(),
}));

vi.mock("@/lib/ipc", () => ({
  explainReadSource: mocks.explainReadSource,
  toIpcError: (cause: unknown) =>
    cause instanceof Error ? cause : new Error(String(cause)),
}));

const OPEN_PARSER = /open src\/parser\.ts:3-8/i;

function Surface({ children }: { children: ReactNode }) {
  return (
    <ExplainSurfaceContext
      value={{
        project: "/p",
        openRef: mocks.openRef,
        ask: mocks.ask,
        openWalkthrough: mocks.openWalkthrough,
      }}
    >
      {children}
    </ExplainSurfaceContext>
  );
}

function codeLines(container: HTMLElement, selector = '[data-slot="line"]') {
  return [...container.querySelectorAll(selector)].map(
    (line) => line.querySelector("code")?.textContent ?? ""
  );
}

describe("ExplainBlock", () => {
  beforeEach(() => {
    mocks.explainReadSource.mockReset();
    mocks.openRef.mockReset();
    mocks.ask.mockReset();
  });

  it("shows a calm placeholder while the block is still streaming", () => {
    render(
      <Surface>
        <ExplainBlock kind="diagram" source='{"nodes": [{"id": "a"' streaming />
      </Surface>
    );

    expect(screen.getByRole("status")).toHaveTextContent("Drawing a diagram…");
  });

  it("falls back to the raw source when a finished block can't be read", () => {
    const source = '{"nodes": [{"id": "a"';
    const { container } = render(
      <Surface>
        <ExplainBlock kind="diagram" source={source} streaming={false} />
      </Surface>
    );

    expect(screen.queryByText("Drawing a diagram…")).not.toBeInTheDocument();
    expect(container).toHaveTextContent(source);
  });

  it("renders steps with links that open their code", () => {
    render(
      <Surface>
        <ExplainBlock
          kind="steps"
          source={JSON.stringify({
            title: "How a request is parsed",
            steps: [
              { title: "Read the body", detail: "Buffers the stream" },
              { title: "Tokenize", ref: "src/parser.ts:3-8" },
            ],
          })}
          streaming={false}
        />
      </Surface>
    );

    expect(screen.getByText("How a request is parsed")).toBeInTheDocument();
    expect(screen.getByText("Read the body")).toBeInTheDocument();
    expect(screen.getByText("Buffers the stream")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: OPEN_PARSER }));

    expect(mocks.openRef).toHaveBeenCalledWith({
      path: "src/parser.ts",
      start: 3,
      end: 8,
    });
  });

  it("shows the referenced lines from disk and highlights the focus", async () => {
    const text = Array.from(
      { length: 30 },
      (_, index) => `const line${index + 1} = ${index + 1};`
    ).join("\n");
    mocks.explainReadSource.mockResolvedValue({ path: "src/loop.ts", text });

    const { container } = render(
      <Surface>
        <ExplainBlock
          kind="excerpt"
          source='{"ref": "src/loop.ts:10-14", "focus": "12-13"}'
          streaming={false}
        />
      </Surface>
    );

    await waitFor(() =>
      expect(codeLines(container)).toEqual([
        "const line10 = 10;",
        "const line11 = 11;",
        "const line12 = 12;",
        "const line13 = 13;",
        "const line14 = 14;",
      ])
    );
    expect(
      codeLines(container, '[data-slot="line"][data-highlighted="true"]')
    ).toEqual(["const line12 = 12;", "const line13 = 13;"]);
    expect(mocks.explainReadSource).toHaveBeenCalledWith("/p", "src/loop.ts");
  });

  it("pins each note under the code with the lines it explains", async () => {
    mocks.explainReadSource.mockResolvedValue({
      path: "src/loop.ts",
      text: "a\nb\nc\nd\ne",
    });

    render(
      <Surface>
        <ExplainBlock
          kind="excerpt"
          source={JSON.stringify({
            ref: "src/loop.ts:1-5",
            notes: [
              { lines: "2-3", text: "Opens the file" },
              { lines: "5", text: "Closes it" },
            ],
            note: "The file never stays open",
          })}
          streaming={false}
        />
      </Surface>
    );

    const notes = await screen.findByRole("list", { name: "Notes" });
    expect(
      [...notes.querySelectorAll("li")].map((item) => item.textContent)
    ).toEqual(["Lines 2–3Opens the file", "Line 5Closes it"]);
    expect(screen.getByText("The file never stays open")).toBeInTheDocument();
  });

  it("reads a sequence as numbered messages naming who talks to whom", () => {
    render(
      <Surface>
        <ExplainBlock
          kind="sequence"
          source={JSON.stringify({
            title: "The id comes back before the answer",
            actors: [
              { id: "ui", label: "Chat panel" },
              { id: "rust", label: "Rust backend" },
            ],
            messages: [
              { from: "ui", to: "rust", label: "Send question" },
              {
                from: "rust",
                to: "ui",
                label: "Run id",
                value: "7",
                reply: true,
              },
            ],
          })}
          streaming={false}
        />
      </Surface>
    );

    expect(
      screen.getByText("The id comes back before the answer")
    ).toBeInTheDocument();
    const participants = screen.getByRole("list", { name: "Participants" });
    expect(participants).toHaveTextContent("Chat panelRust backend");
    const messages = screen.getByRole("list", { name: "Messages, in order" });
    expect(
      [...messages.querySelectorAll("li")].map((item) => item.textContent)
    ).toEqual([
      "From Chat panel to Rust backend: 1. Send question",
      "From Rust backend to Chat panel, reply: 2. Run id7",
    ]);
  });

  it("shows the value a step carries", () => {
    render(
      <Surface>
        <ExplainBlock
          kind="steps"
          source={JSON.stringify({
            steps: [{ title: "Hand back an id", value: '{ "runId": 7 }' }],
          })}
          streaming={false}
        />
      </Surface>
    );

    expect(screen.getByText('{ "runId": 7 }')).toBeInTheDocument();
  });

  it("lays out a before and after as one row per case", () => {
    render(
      <Surface>
        <ExplainBlock
          kind="compare"
          source={JSON.stringify({
            title: "The attribution line names a real account",
            rows: [
              { case: "Team member", before: "@First Last", after: "@octocat" },
              { case: "API key", before: "@user_01KN", after: "(no line)" },
            ],
          })}
          streaming={false}
        />
      </Surface>
    );

    const table = screen.getByRole("table");
    const rows = [...table.querySelectorAll("tr")].map((row) =>
      [...row.querySelectorAll("th, td")].map((cell) => cell.textContent)
    );
    expect(rows).toEqual([
      ["Case", "Before", "After"],
      ["Team member", "@First Last", "@octocat"],
      ["API key", "@user_01KN", "(no line)"],
    ]);
    expect(
      screen.getByText("The attribution line names a real account")
    ).toBeInTheDocument();
  });
});
