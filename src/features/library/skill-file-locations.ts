import type { FileRow } from "@/lib/ipc-types";
import { fileNodeId } from "@/lib/tree";

import type { LibraryLocation } from "./library-model";
import { parentPath } from "./library-paths";

/** A folder listed under a skill's row; the row's id keeps a skill reached twice apart. */
export function skillFolderId(skillEntryId: string, path: string): string {
  return `dir:${skillEntryId}:${path}`;
}

/** A skill file sits under its skill's row, inside the folders between the two. */
export function locateSkillFiles(
  locations: Map<string, LibraryLocation>,
  skillFiles: readonly FileRow[],
  indexed: readonly FileRow[]
): void {
  const skillsByFolder = new Map(
    indexed
      .filter((file) => file.kind === "skill")
      .map((file) => [parentPath(file.path), fileNodeId(file.id)])
  );
  for (const file of skillFiles) {
    const between: string[] = [];
    let folder = parentPath(file.path);
    let skillId = skillsByFolder.get(folder);
    while (skillId === undefined && parentPath(folder) !== folder) {
      between.unshift(folder);
      folder = parentPath(folder);
      skillId = skillsByFolder.get(folder);
    }
    const above = skillId === undefined ? undefined : locations.get(skillId);
    if (skillId !== undefined && above) {
      locations.set(fileNodeId(file.id), {
        branchIds: [
          ...above.branchIds,
          skillId,
          ...between.map((path) => skillFolderId(skillId, path)),
        ],
      });
    }
  }
}
