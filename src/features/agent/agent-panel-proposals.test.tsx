import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentProposal } from "@/lib/agent-ipc-types";
import { IpcError } from "@/lib/ipc";

import { PROPOSAL, renderPanel, suggested } from "./agent-panel.fixtures";

const mocks = vi.hoisted(() => ({ saveSuggestion: vi.fn() }));
vi.mock("@/lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ipc")>()),
  saveSuggestion: mocks.saveSuggestion,
}));

const QUALITY = { fileId: 5, path: "/skills/quality/SKILL.md" };
const SMELLS = {
  fileId: null,
  path: "/skills/quality/references/smells.md",
};

const change = (
  kind: AgentProposal["kind"],
  path: string,
  fields: Partial<AgentProposal> = {}
): AgentProposal => ({
  kind,
  fileId: null,
  path,
  to: null,
  before: "",
  after: "",
  hash: null,
  ...fields,
});

const region = (name: string) => screen.getByRole("region", { name });

function saving(button: string, proposal: AgentProposal) {
  mocks.saveSuggestion.mockResolvedValue(null);
  const rendered = renderPanel({ proposals: [proposal] });
  fireEvent.click(screen.getByRole("button", { name: button }));
  return rendered;
}

describe("AgentPanel suggestions for other files", () => {
  afterEach(() => vi.clearAllMocks());

  it("names each file, so suggestions for several files read apart", () => {
    renderPanel({
      proposals: [suggested(PROPOSAL), suggested("# Better", QUALITY)],
    });

    expect(region("Suggested edit to ux-rules/SKILL.md")).toBeTruthy();
    expect(region("Suggested edit to quality/SKILL.md")).toBeTruthy();
  });

  it("saves an edit to a file that is not open straight to disk", async () => {
    const edit = suggested("# Better", QUALITY);

    const { session, onApply } = saving("Save to file", edit);

    await waitFor(() =>
      expect(session.proposalSaved).toHaveBeenCalledWith(edit)
    );
    expect(mocks.saveSuggestion).toHaveBeenCalledWith(edit);
    expect(onApply).not.toHaveBeenCalled();
  });

  it("names an edit to a skill's reference the library does not list", () => {
    renderPanel({ proposals: [suggested("# Smells, sharper", SMELLS)] });

    expect(region("Suggested edit to references/smells.md")).toBeTruthy();
  });

  it("shows a new file's content and creates it on save", async () => {
    const created = change("create", "/skills/quality/references/css.md", {
      after: "# CSS rules",
    });

    const { session } = saving("Create file", created);

    expect(
      region("Suggested new file references/css.md").textContent
    ).toContain("# CSS rules");
    await waitFor(() =>
      expect(session.proposalSaved).toHaveBeenCalledWith(created)
    );
    expect(mocks.saveSuggestion).toHaveBeenCalledWith(created);
  });

  it("calls a move within its folder a rename, and shows where a move lands", () => {
    renderPanel({
      proposals: [
        change("move", "/skills/a/old.md", { to: "/skills/a/new.md" }),
        change("move", "/skills/a", { to: "/archive/skills/a" }),
      ],
    });

    const rename = region("Suggested rename of a/old.md");
    expect(rename.textContent).toContain("new.md");
    expect(screen.getAllByRole("button", { name: "Rename" }).length).toBe(1);
    expect(region("Suggested move of skills/a").textContent).toContain(
      "/archive/skills/a"
    );
  });

  it("saves a move, so what is left can follow it", async () => {
    const moved = change("move", "/skills/a", { to: "/archive/skills/a" });

    const { session } = saving("Move", moved);

    await waitFor(() =>
      expect(session.proposalSaved).toHaveBeenCalledWith(moved)
    );
    expect(mocks.saveSuggestion).toHaveBeenCalledWith(moved);
  });

  it("shows what a deleted file held and says a folder goes whole, both to the Trash", () => {
    renderPanel({
      proposals: [
        change("delete", "/skills/a/notes.md", {
          before: "# Notes to lose",
          hash: "h",
        }),
        change("delete", "/skills/b"),
      ],
    });

    expect(region("Suggested delete of a/notes.md").textContent).toContain(
      "# Notes to lose"
    );
    expect(region("Suggested delete of skills/b").textContent).toContain(
      "everything in it"
    );
    expect(
      screen.getAllByRole("button", { name: "Move to Trash" })
    ).toHaveLength(2);
  });

  it("dismisses one suggestion and not another for the same file", () => {
    const edit = suggested("# Better", QUALITY);
    const removal = change("delete", QUALITY.path, { hash: "h" });
    const { session } = renderPanel({ proposals: [edit, removal] });

    fireEvent.click(
      screen.getAllByRole("button", { name: "Dismiss" })[1] as HTMLElement
    );

    expect(session.dismissProposal).toHaveBeenCalledWith(removal);
  });

  it("keeps the suggestion and says why when the file changed since it was read", async () => {
    mocks.saveSuggestion.mockRejectedValue(
      new IpcError({ code: "conflict", message: "SKILL.md changed on disk" })
    );
    const { session } = renderPanel({
      proposals: [suggested("# Better", QUALITY)],
    });

    fireEvent.click(screen.getByRole("button", { name: "Save to file" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "changed since"
    );
    expect(session.proposalSaved).not.toHaveBeenCalled();
  });
});
