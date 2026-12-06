import "@testing-library/jest-dom/vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { FileRow, FolderEntry, Root } from "@/lib/ipc-types";

import { LibraryTree } from "./library-tree";

const HOME = "/Users/me";
const SKILLS = `${HOME}/.agents/skills`;
const UX_RULES = `${SKILLS}/ux-rules`;
const OTHER_FILE = "Not a skill, agent, or rule";

const roots: Root[] = [
  { id: 1, path: `${HOME}/.agents`, enabled: true, addedAt: 0 },
];

function skill(id: number, name: string): FileRow {
  return {
    id,
    rootId: 1,
    path: `${SKILLS}/${name}/SKILL.md`,
    relPath: `skills/${name}/SKILL.md`,
    kind: "skill",
    name,
    description: null,
    aliases: [],
    projectDir: null,
    repositoryDir: null,
    size: 1,
    mtimeNs: 1,
    hash: `h${id}`,
    isSymlink: false,
    symlinkTarget: null,
    firstSeenAt: 0,
    lastSeenScanId: 1,
    deletedAt: null,
  };
}

const uxRules = skill(1, "ux-rules");
const notion = skill(2, "notion");
const smells: FileRow = {
  ...skill(3, "ux-rules"),
  kind: "skill-file",
  name: null,
  path: `${UX_RULES}/references/design-smells.md`,
  relPath: "skills/ux-rules/references/design-smells.md",
};
const files = [uxRules, notion, smells];

function entry(path: string, isDir: boolean): FolderEntry {
  return {
    name: path.split("/").at(-1) ?? path,
    path,
    isDir,
    isSymlink: false,
  };
}

const disk: Record<string, FolderEntry[]> = {
  [UX_RULES]: [
    entry(`${UX_RULES}/SKILL.md`, false),
    entry(`${UX_RULES}/references`, true),
    entry(`${UX_RULES}/logo.png`, false),
  ],
  [`${UX_RULES}/references`]: [
    entry(`${UX_RULES}/references/design-smells.md`, false),
  ],
};

function pathOf(payload: unknown): string {
  return typeof payload === "object" &&
    payload !== null &&
    "path" in payload &&
    typeof payload.path === "string"
    ? payload.path
    : "";
}

beforeAll(() => {
  mockIPC((command, payload) => {
    if (command === "plugin:path|resolve_directory") {
      return HOME;
    }
    if (command === "list_skills_holding_more") {
      return [uxRules.id];
    }
    if (command === "list_folder") {
      return disk[pathOf(payload)] ?? [];
    }
    return null;
  });
});

function renderTree(
  onSelectFile = vi.fn(),
  selectedFileId: number | null = null
) {
  render(
    <LibraryTree
      expandAll={false}
      favoritePaths={new Set()}
      files={files}
      indexedFiles={files}
      mode="grouped"
      onSelectFile={onSelectFile}
      onToggleFavorite={() => Promise.resolve()}
      project={null}
      roots={roots}
      selectedAlias={null}
      selectedFileId={selectedFileId}
      showAliases={false}
      showOtherFiles={false}
    />
  );
  return onSelectFile;
}

// Rows move under "Personal" once the home folder resolves.
async function skillRow(name: string) {
  await screen.findByText("Personal · every project");
  fireEvent.click(screen.getByText("skills"));
  return screen.findByRole("treeitem", { name });
}

function chevronOf(row: HTMLElement): Element {
  const chevron = row.querySelector('[data-slot="item-indicator"]');
  if (!chevron) {
    throw new Error("row has no chevron");
  }
  return chevron;
}

describe("LibraryTree grouped, a skill with files beside its SKILL.md", () => {
  it("opens the skill on click and only shows its files from the chevron", async () => {
    const onSelectFile = renderTree();
    const row = await skillRow("ux-rules");

    fireEvent.click(within(row).getByText("ux-rules"));

    expect(onSelectFile).toHaveBeenCalledWith(uxRules, null);
    expect(row).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(chevronOf(row));

    const references = await within(row).findByRole("treeitem", {
      name: "references",
    });
    expect(
      within(row).getByRole("treeitem", { name: "logo.png" })
    ).toHaveAccessibleDescription(OTHER_FILE);
    expect(
      within(row).queryByRole("treeitem", { name: "SKILL.md" })
    ).toBeNull();

    fireEvent.click(within(references).getByText("references"));
    const reference = await within(references).findByRole("treeitem", {
      name: "design-smells.md",
    });

    expect(reference).not.toHaveAccessibleDescription(OTHER_FILE);
    fireEvent.click(within(reference).getByText("design-smells.md"));
    expect(onSelectFile).toHaveBeenLastCalledWith(smells, null);
  });

  it("opens the skill and the folders above a skill file picked elsewhere", async () => {
    renderTree(vi.fn(), smells.id);

    const reference = await screen.findByRole("treeitem", {
      name: "design-smells.md",
    });

    expect(reference).toHaveAttribute("aria-selected", "true");
  });

  it("leaves a skill holding only its SKILL.md a plain row", async () => {
    renderTree();
    const row = await skillRow("notion");

    expect(row).not.toHaveAttribute("aria-expanded");
  });
});
