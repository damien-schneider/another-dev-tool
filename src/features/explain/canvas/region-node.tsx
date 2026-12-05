import { cn } from "@ctrl-ui/react/lib/cn";
import { FlowHandle, type FlowHandleProps } from "@ctrl-ui/react/ui/flow";
import {
  type Node,
  type NodeProps,
  Position,
  useViewportStore,
} from "@xyflow/react";

import type { AtlasBox } from "./atlas-layout";
import type { WalkthroughMark } from "./walkthrough-spec";

export interface RegionData extends Record<string, unknown> {
  box: AtlasBox;
  /** Whether its children are drawn; a closed folder shows a count instead. */
  open: boolean;
  mark: WalkthroughMark | null;
  /** Marked paths below this folder. */
  marked: number;
  /** The bucketed zoom, so labels stay readable however far out the camera is. */
  zoom: number;
  /** Whether an edge ends here and needs handles. */
  linked: boolean;
  /** Whether the stop points here, so it stays findable however far out the camera is. */
  spot: boolean;
}

export type RegionNode = Node<RegionData, "region">;

export const MARK_LABELS: Record<WalkthroughMark, string> = {
  new: "New",
  changed: "Changed",
  removed: "Removed",
};

const MARK_STYLES: Record<WalkthroughMark, string> = {
  new: "border-[var(--success)] text-[var(--success-text)] bg-[oklch(from_var(--success)_l_c_h/0.14)]",
  changed:
    "border-[var(--warning)] text-[var(--warning-text)] bg-[oklch(from_var(--warning)_l_c_h/0.14)]",
  removed:
    "border-[var(--destructive)] text-[var(--destructive-text)] bg-[oklch(from_var(--destructive)_l_c_h/0.14)]",
};

const MARK_BORDERS: Record<WalkthroughMark, string> = {
  new: "border-[var(--success)]",
  changed: "border-[var(--warning)]",
  removed: "border-[var(--destructive)]",
};

/** Files only get text once it can be read; below this zoom they are cells. */
const FILE_TEXT_ZOOM = 0.4;
const BASE_FONT = 12;
/** The share of a folder's header its name may fill. */
const HEADER_TEXT = 0.6;
const CHAR_EM = 0.62;

const HIDDEN_HANDLE: FlowHandleProps["style"] = {
  "--cui-flow-handle-size": "1px",
  "--cui-flow-handle-background": "transparent",
  "--cui-flow-handle-border-width": "0px",
};

/** A label that reads at 12px on screen at any zoom, as long as the box can hold it. */
export function labelSize(box: AtlasBox, text: string, zoom: number): number {
  const wanted = BASE_FONT / zoom;
  const fits = box.width / (text.length * CHAR_EM + 2);
  return Math.max(BASE_FONT, Math.min(wanted, fits));
}

function MarkBadge({ mark, size }: { mark: WalkthroughMark; size: number }) {
  return (
    <span
      className={cn(
        "rounded-sm border px-1 leading-tight font-medium",
        MARK_STYLES[mark]
      )}
      style={{ fontSize: size }}
    >
      {MARK_LABELS[mark]}
    </span>
  );
}

function childSummary({ box }: RegionData): string {
  if (box.kind === "collapsed") {
    return `${box.childCount} files`;
  }
  return box.childCount === 1 ? "1 item" : `${box.childCount} items`;
}

function FolderLabel({ data }: { data: RegionData }) {
  const { box, mark, marked, zoom, open } = data;
  const name = box.path === "" ? "Repository" : box.name;
  // An open folder's name stays in its header, above its children.
  const size = open
    ? Math.min(labelSize(box, name, zoom), box.header * HEADER_TEXT)
    : labelSize(box, name, zoom);
  return (
    <div
      className={cn(
        "bg-background/85 text-foreground absolute top-0 left-0 flex max-w-full flex-wrap items-center gap-x-[0.5em] rounded-br-md px-[0.4em] py-[0.15em] leading-tight",
        !open && "bg-transparent"
      )}
      style={{ fontSize: size }}
    >
      <span className="truncate font-medium">{name}</span>
      {open ? null : (
        <span className="text-muted-foreground">{childSummary(data)}</span>
      )}
      {mark ? <MarkBadge mark={mark} size={size * 0.85} /> : null}
      {marked > 0 && !open ? (
        <span className="text-muted-foreground">{`${marked} marked inside`}</span>
      ) : null}
    </div>
  );
}

function FileLabel({ data }: { data: RegionData }) {
  const { box, mark, zoom } = data;
  if (zoom < FILE_TEXT_ZOOM) {
    return mark ? <span className="sr-only">{MARK_LABELS[mark]}</span> : null;
  }
  return (
    <div className="flex size-full min-w-0 items-center gap-1.5 px-2">
      <span
        className={cn(
          "text-foreground min-w-0 truncate font-mono text-xs",
          box.kind === "ghost" && "text-muted-foreground line-through"
        )}
      >
        {box.name}
      </span>
      {mark ? <MarkBadge mark={mark} size={11} /> : null}
    </div>
  );
}

function regionClass({ box, open, mark }: RegionData): string {
  const isFile = box.kind === "file" || box.kind === "ghost";
  return cn(
    "relative size-full overflow-hidden rounded-md border",
    isFile ? "bg-card" : "bg-[oklch(from_var(--foreground)_l_c_h/0.025)]",
    box.kind === "root" && "border-transparent",
    box.kind === "ghost" && "border-dashed bg-transparent opacity-80",
    !open &&
      box.kind === "folder" &&
      "bg-[oklch(from_var(--foreground)_l_c_h/0.06)]",
    mark ? cn("border-2", MARK_BORDERS[mark]) : "border-border"
  );
}

/** Screen pixels of the ring around a spot, and of the gap between ring and box. */
const SPOT_RING = 3;
const SPOT_GAP = 3;

/**
 * A ring around the box the stop points at, and its name above it, drawn at
 * the same size on screen at any zoom. It reads the exact zoom rather than
 * the bucket, and only a stop's few spots do.
 */
function Spot({ box, labelled }: { box: AtlasBox; labelled: boolean }) {
  const zoom = useViewportStore((state) => state.transform[2]);
  const inset = -(SPOT_RING + SPOT_GAP) / zoom;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute rounded-md border-solid border-(--primary)"
      data-slot="atlas-spot"
      style={{ inset, borderWidth: SPOT_RING / zoom }}
    >
      {labelled ? (
        <span
          className="bg-primary text-primary-foreground absolute bottom-full left-0 mb-1 origin-bottom-left rounded-sm px-1.5 py-0.5 font-mono text-xs whitespace-nowrap"
          style={{ transform: `scale(${1 / zoom})` }}
        >
          {box.name}
        </span>
      ) : null}
    </div>
  );
}

export function AtlasRegion({ data, selected }: NodeProps<RegionNode>) {
  const { box, linked, spot } = data;
  const isFile = box.kind === "file" || box.kind === "ghost";
  // Files lose their names when zoomed out, so a spotted file carries its own.
  const labelled = isFile && data.zoom < FILE_TEXT_ZOOM;
  return (
    <>
      {spot ? <Spot box={box} labelled={labelled} /> : null}
      <div
        className={cn(
          regionClass(data),
          "data-[selected=true]:outline-(--primary) data-[selected=true]:outline-solid"
        )}
        data-kind={box.kind}
        data-path={box.path}
        data-selected={selected}
        style={selected ? { outlineWidth: 2 / data.zoom } : undefined}
      >
        {linked ? (
          <FlowHandle
            isConnectable={false}
            position={Position.Left}
            style={HIDDEN_HANDLE}
            type="target"
          />
        ) : null}
        {isFile ? <FileLabel data={data} /> : <FolderLabel data={data} />}
        {linked ? (
          <FlowHandle
            isConnectable={false}
            position={Position.Right}
            style={HIDDEN_HANDLE}
            type="source"
          />
        ) : null}
      </div>
    </>
  );
}
