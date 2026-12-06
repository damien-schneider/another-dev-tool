import {
  TreeItem,
  TreeItemIndicator,
  TreeItemLabel,
  TreeItemTrigger,
} from "@ctrl-ui/react/ui/tree";
import { CircleAlert, File, Link2 } from "lucide-react";
import { useId } from "react";

import { DIMMED_STYLE, ICON_CLASS, StatusMark } from "../entry-item";
import type { FolderRow } from "./folder-listing";

const FAILED_STYLE = {
  "--cui-tree-item-trigger-foreground": "var(--destructive-text)",
} as const;

export type Row<Type extends FolderRow["type"]> = Extract<
  FolderRow,
  { type: Type }
>;

export function LinkMark({ id }: { id: string }) {
  return (
    <StatusMark
      icon={<Link2 aria-hidden="true" className={ICON_CLASS} />}
      id={id}
      label="Symbolic link"
    />
  );
}

export function OtherFileItem({ row }: { row: Row<"other"> }) {
  const statusId = useId();
  const describedBy = [
    `${statusId}-other`,
    row.linked ? `${statusId}-link` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <TreeItem aria-describedby={describedBy} label={row.name} value={row.id}>
      <TreeItemTrigger style={DIMMED_STYLE} title={row.path}>
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <TreeItemIndicator />
          <File aria-hidden="true" className={ICON_CLASS} />
          <TreeItemLabel>{row.name}</TreeItemLabel>
          {row.linked ? <LinkMark id={`${statusId}-link`} /> : null}
          <span className="sr-only" id={`${statusId}-other`}>
            Not a skill, agent, or rule
          </span>
        </span>
      </TreeItemTrigger>
    </TreeItem>
  );
}

export function ListingFailureItem({
  message,
  path,
}: {
  message: string;
  path: string;
}) {
  const messageId = useId();
  return (
    <TreeItem
      aria-describedby={messageId}
      label="Couldn't list this folder"
      value={`failure:${path}`}
    >
      <TreeItemTrigger style={FAILED_STYLE} title={message}>
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <TreeItemIndicator />
          <CircleAlert aria-hidden="true" className={ICON_CLASS} />
          <TreeItemLabel>Couldn't list this folder</TreeItemLabel>
          <span className="sr-only" id={messageId}>
            {message}
          </span>
        </span>
      </TreeItemTrigger>
    </TreeItem>
  );
}
