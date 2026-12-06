import { Input } from "@ctrl-ui/react/ui/input";
import { ScrollArea } from "@ctrl-ui/react/ui/scroll-area";
import {
  Tree,
  TreeItem,
  TreeItemContent,
  TreeItemIndicator,
  TreeItemLabel,
  TreeItemTrigger,
} from "@ctrl-ui/react/ui/tree";
import { Text } from "@ctrl-ui/react/ui/typography";
import { Check } from "lucide-react";
import { useState } from "react";

import type { ChangedFile } from "@/lib/review-ipc-types";

import { StatusLetter } from "./file-section";

interface Folder {
  name: string;
  path: string;
  folders: Folder[];
  files: ChangedFile[];
}

const DIMMED_STYLE = {
  "--cui-tree-item-trigger-foreground": "var(--muted-foreground)",
} as const;

function grow(files: readonly ChangedFile[]): Folder {
  const root: Folder = { name: "", path: "", folders: [], files: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      const path = folder.path ? `${folder.path}/${part}` : part;
      let next = folder.folders.find((child) => child.path === path);
      if (!next) {
        next = { name: part, path, folders: [], files: [] };
        folder.folders.push(next);
      }
      folder = next;
    }
    folder.files.push(file);
  }
  return root;
}

/** A folder holding only one folder reads as one row, "src/features". */
function squash(folder: Folder): Folder {
  const folders = folder.folders.map(squash);
  const [only] = folders;
  if (
    folder.path &&
    folder.files.length === 0 &&
    folders.length === 1 &&
    only
  ) {
    return { ...only, name: `${folder.name}/${only.name}` };
  }
  return { ...folder, folders };
}

function folderPaths(folder: Folder): string[] {
  return folder.folders.flatMap((child) => [
    `dir:${child.path}`,
    ...folderPaths(child),
  ]);
}

function FileItem({ file }: { file: ChangedFile }) {
  const name = file.path.slice(file.path.lastIndexOf("/") + 1);
  return (
    <TreeItem label={name} value={file.path}>
      <TreeItemTrigger
        style={file.viewed ? DIMMED_STYLE : undefined}
        title={file.path}
      >
        <StatusLetter status={file.status} />
        <TreeItemLabel>{name}</TreeItemLabel>
        {file.viewed ? (
          <Check
            aria-label="Viewed"
            className="text-muted-foreground size-3.5 shrink-0"
          />
        ) : null}
      </TreeItemTrigger>
    </TreeItem>
  );
}

function FolderItem({ folder }: { folder: Folder }) {
  return (
    <TreeItem label={folder.name} value={`dir:${folder.path}`}>
      <TreeItemTrigger title={folder.path}>
        <TreeItemIndicator />
        <TreeItemLabel>{folder.name}</TreeItemLabel>
      </TreeItemTrigger>
      <TreeItemContent>
        <FolderChildren folder={folder} />
      </TreeItemContent>
    </TreeItem>
  );
}

function FolderChildren({ folder }: { folder: Folder }) {
  return (
    <>
      {folder.folders.map((child) => (
        <FolderItem folder={child} key={child.path} />
      ))}
      {folder.files.map((file) => (
        <FileItem file={file} key={file.path} />
      ))}
    </>
  );
}

/** Changed files by folder; choosing one scrolls the diff to it. */
export function FileTree({
  files,
  current,
  onChoose,
}: {
  files: readonly ChangedFile[];
  current: string | null;
  onChoose: (path: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const words = filter.trim().toLowerCase();
  const shown = words
    ? files.filter((file) => file.path.toLowerCase().includes(words))
    : files;
  const root = squash(grow(shown));
  const viewed = files.filter((file) => file.viewed).length;

  return (
    <nav aria-label="Changed files" className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-1.5 p-2">
        <Input
          aria-label="Filter files"
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Filter files"
          size="sm"
          value={filter}
        />
        <Text className="mx-1" numeric size="caption" tone="muted">
          {`${viewed} of ${files.length} viewed`}
        </Text>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <Tree
          aria-label="Changed files"
          defaultExpandedValue={folderPaths(root)}
          key={words}
          onValueChange={(value) => {
            const [path] = value;
            if (path && !path.startsWith("dir:")) {
              onChoose(path);
            }
          }}
          selectionMode="single"
          value={current ? [current] : []}
        >
          <FolderChildren folder={root} />
        </Tree>
        {shown.length === 0 ? (
          <Text as="p" className="mx-3 my-2" size="label" tone="muted">
            No file matches
          </Text>
        ) : null}
      </ScrollArea>
    </nav>
  );
}
