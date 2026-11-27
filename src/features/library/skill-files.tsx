import {
  TreeItem,
  TreeItemContent,
  TreeItemIndicator,
  TreeItemLabel,
  TreeItemTrigger,
} from "@ctrl-ui/react/ui/tree";
import { createContext, useContext, useEffect, useId, useState } from "react";

import { onIndexUpdated } from "@/lib/events";
import { listSkillsHoldingMore } from "@/lib/ipc";
import type { FolderEntry } from "@/lib/ipc-types";

import { DIMMED_STYLE, EntryItem } from "./entry-item";
import type { FolderLookup } from "./folders/folder-listing";
import {
  LinkMark,
  ListingFailureItem,
  OtherFileItem,
} from "./folders/listed-rows";
import { useFolderEntries } from "./folders/use-folder-entries";
import { skillFolderId } from "./skill-file-locations";

const NONE: ReadonlySet<number> = new Set();

export interface SkillFilesListing {
  holdingMore: ReadonlySet<number>;
  /** The indexed files a listing turns into rows that open. */
  lookup: FolderLookup | null;
}

export const SkillFilesContext = createContext<SkillFilesListing>({
  holdingMore: NONE,
  lookup: null,
});

/** Ids of the skills whose folder holds references, scripts or assets beside SKILL.md. */
export function useSkillsHoldingMore(enabled: boolean): ReadonlySet<number> {
  const [ids, setIds] = useState(NONE);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    const load = () =>
      listSkillsHoldingMore().then(
        (next) => {
          if (active) {
            setIds(new Set(next));
          }
        },
        () => undefined
      );
    load();
    const unlisten = onIndexUpdated(load);
    return () => {
      active = false;
      unlisten.then((stop) => stop());
    };
  }, [enabled]);

  return enabled ? ids : NONE;
}

function ListedFolderItem({
  entry,
  owner,
}: {
  entry: FolderEntry;
  owner: string;
}) {
  const statusId = useId();
  const { lookup } = useContext(SkillFilesContext);
  const holdsIndexed = lookup?.agentFolders.has(entry.path) ?? false;
  return (
    <TreeItem
      aria-describedby={entry.isSymlink ? `${statusId}-link` : undefined}
      expandable
      label={entry.name}
      value={skillFolderId(owner, entry.path)}
    >
      <TreeItemTrigger
        style={holdsIndexed ? undefined : DIMMED_STYLE}
        title={entry.path}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <TreeItemIndicator />
          <TreeItemLabel>{entry.name}</TreeItemLabel>
          {entry.isSymlink ? <LinkMark id={`${statusId}-link`} /> : null}
        </span>
      </TreeItemTrigger>
      <TreeItemContent>
        <SkillFiles owner={owner} path={entry.path} />
      </TreeItemContent>
    </TreeItem>
  );
}

function byFolderThenName(left: FolderEntry, right: FolderEntry): number {
  return (
    Number(right.isDir) - Number(left.isDir) ||
    left.name.localeCompare(right.name)
  );
}

// Lists on mount: safe only because a closed row's content is unmounted.
export function SkillFiles({
  owner,
  path,
  skillFile,
}: {
  /** The skill row's id, so a skill reached twice never repeats a row id. */
  owner: string;
  path: string;
  skillFile?: string;
}) {
  const { entries, failure } = useFolderEntries(path);
  const { lookup } = useContext(SkillFilesContext);
  const rows = entries
    .filter((entry) => entry.path !== skillFile)
    .sort(byFolderThenName);
  return (
    <>
      {rows.map((entry) => {
        if (entry.isDir) {
          return (
            <ListedFolderItem entry={entry} key={entry.path} owner={owner} />
          );
        }
        const indexed = lookup?.entriesByPath.get(entry.path);
        if (indexed) {
          return <EntryItem entry={indexed} key={entry.path} />;
        }
        return (
          <OtherFileItem
            key={entry.path}
            row={{
              type: "other",
              id: `other:${owner}:${entry.path}`,
              path: entry.path,
              name: entry.name,
              linked: entry.isSymlink,
            }}
          />
        );
      })}
      {failure === null ? null : (
        <ListingFailureItem message={failure} path={`${owner}:${path}`} />
      )}
    </>
  );
}

export function useHoldsMore(fileId: number): boolean {
  return useContext(SkillFilesContext).holdingMore.has(fileId);
}
