import type {
  CodeDiffAnnotation,
  DiffLineRange,
} from "@ctrl-ui/react/lib/diff";
import { Badge } from "@ctrl-ui/react/ui/badge";
import { Checkbox } from "@ctrl-ui/react/ui/checkbox";
import { CodeDiff } from "@ctrl-ui/react/ui/code-diff";
import { Skeleton } from "@ctrl-ui/react/ui/skeleton";
import { Text, type TypeTone } from "@ctrl-ui/react/ui/typography";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { type ReactNode, type Ref, useId } from "react";

import { formatSize } from "@/lib/format-size";
import type {
  ChangedFile,
  FileSide,
  FileStatus,
  FileTexts,
} from "@/lib/review-ipc-types";
import { IconButton } from "@/shared/components/icon-button";

import { sideText } from "../code-selection";
import type { DiffNote } from "./diff-annotations";

export interface DiffOptions {
  split: boolean;
  wrap: boolean;
  ignoreWhitespace: boolean;
}

const STATUS: Record<
  FileStatus,
  { letter: string; label: string; tone: TypeTone }
> = {
  added: { letter: "A", label: "Added", tone: "success" },
  modified: { letter: "M", label: "Modified", tone: "warning" },
  deleted: { letter: "D", label: "Deleted", tone: "danger" },
  renamed: { letter: "R", label: "Renamed", tone: "primary" },
  copied: { letter: "C", label: "Copied", tone: "primary" },
  typeChanged: { letter: "T", label: "Type changed", tone: "muted" },
};

const NO_MODE = "000000";

export function StatusLetter({ status }: { status: FileStatus }) {
  const { letter, label, tone } = STATUS[status];
  return (
    <Text
      aria-label={label}
      className="w-3 shrink-0 text-center"
      mono
      size="caption"
      title={label}
      tone={tone}
      weight="semibold"
    >
      {letter}
    </Text>
  );
}

type Shown = "text" | "image" | "binary" | "tooLarge" | "submodule";

/** The first of these either side has decides how the file shows. */
const SHOWN_ORDER: readonly Shown[] = [
  "submodule",
  "tooLarge",
  "image",
  "binary",
];

function shownAs(texts: FileTexts): Shown {
  return (
    SHOWN_ORDER.find(
      (kind) => texts.old.kind === kind || texts.new.kind === kind
    ) ?? "text"
  );
}

function sizeOf(side: FileSide) {
  return side.kind === "binary" || side.kind === "tooLarge" ? side.size : 0;
}

function ImageSide({ side, label }: { side: FileSide; label: string }) {
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <Text as="figcaption" size="caption" tone="muted">
        {label}
      </Text>
      {side.kind === "image" ? (
        <img
          alt={label}
          className="border-border max-h-96 max-w-full self-start rounded border object-contain"
          src={`data:${side.mediaType};base64,${side.base64}`}
        />
      ) : (
        <Text size="label" tone="muted">
          No file
        </Text>
      )}
    </figure>
  );
}

function Placeholder({ children }: { children: ReactNode }) {
  return (
    <Text as="p" className="mx-4 my-3" size="label" tone="muted">
      {children}
    </Text>
  );
}

const SHORT_OID = 7;

function FileBody({
  file,
  texts,
  options,
  selected,
  onSelectedChange,
  annotations,
  renderAnnotation,
}: Pick<
  FileSectionProps,
  | "file"
  | "options"
  | "selected"
  | "onSelectedChange"
  | "annotations"
  | "renderAnnotation"
> & { texts: FileTexts }) {
  const shown = shownAs(texts);
  if (shown === "image") {
    return (
      <div className="grid grid-cols-2 gap-4 p-4">
        <ImageSide label="Before" side={texts.old} />
        <ImageSide label="After" side={texts.new} />
      </div>
    );
  }
  if (shown === "submodule") {
    const oid = (side: FileSide) =>
      side.kind === "submodule" ? side.oid.slice(0, SHORT_OID) : "none";
    return (
      <Placeholder>{`Submodule moved from ${oid(texts.old)} to ${oid(texts.new)}`}</Placeholder>
    );
  }
  if (shown === "binary" || shown === "tooLarge") {
    const size = Math.max(sizeOf(texts.old), sizeOf(texts.new));
    return (
      <Placeholder>
        {shown === "binary"
          ? `Binary file, ${formatSize(size)}`
          : `Too large to show here (${formatSize(size)}). Open it on GitHub instead.`}
      </Placeholder>
    );
  }
  const modeChanged =
    file.oldMode !== file.newMode &&
    file.oldMode !== NO_MODE &&
    file.newMode !== NO_MODE;
  return (
    <CodeDiff
      annotations={annotations}
      diffStyle={options.split ? "split" : "unified"}
      emptyLabel={
        modeChanged
          ? `Only the mode changed, from ${file.oldMode} to ${file.newMode}`
          : "No changes to show"
      }
      header={false}
      ignoreWhitespace={options.ignoreWhitespace}
      maxHeight="none"
      name={file.path}
      newText={sideText(texts.new)}
      oldText={sideText(texts.old)}
      onSelectedLinesChange={onSelectedChange}
      overflow={options.wrap ? "wrap" : "scroll"}
      renderAnnotation={renderAnnotation}
      selectedLines={selected}
    />
  );
}

export interface FileSectionProps {
  file: ChangedFile;
  texts: FileTexts | undefined;
  open: boolean;
  /** Why the file starts collapsed, such as "Lockfile". */
  heldBack: string | null;
  onOpenChange: (open: boolean) => void;
  onViewedChange: (viewed: boolean) => void;
  options: DiffOptions;
  selected: readonly DiffLineRange[];
  onSelectedChange: (next: DiffLineRange[]) => void;
  annotations: readonly CodeDiffAnnotation<DiffNote>[];
  renderAnnotation: (annotation: CodeDiffAnnotation<DiffNote>) => ReactNode;
  onOpenGithub: () => void;
  ref?: Ref<HTMLElement>;
}

/** One changed file: a sticky header with its state, and its diff below while open. */
export function FileSection({
  file,
  texts,
  open,
  heldBack,
  onOpenChange,
  onViewedChange,
  onOpenGithub,
  ref,
  ...body
}: FileSectionProps) {
  const viewedId = useId();
  const slash = file.path.lastIndexOf("/");
  const folder = file.path.slice(0, slash + 1);
  const name = file.path.slice(slash + 1);

  return (
    <section
      aria-label={file.path}
      className="border-border border-b"
      data-path={file.path}
      ref={ref}
    >
      <div className="bg-background border-border sticky top-0 z-10 flex items-center gap-2 border-b px-2 py-1">
        <IconButton
          aria-expanded={open}
          label={open ? "Collapse file" : "Expand file"}
          onClick={() => onOpenChange(!open)}
        >
          {open ? <ChevronDown /> : <ChevronRight />}
        </IconButton>
        <StatusLetter status={file.status} />
        <Text className="min-w-0 truncate" mono size="label" title={file.path}>
          <span className="text-muted-foreground">{folder}</span>
          {name}
        </Text>
        {file.oldPath !== null && file.oldPath !== file.path ? (
          <Text className="min-w-0 truncate" mono size="caption" tone="muted">
            {`from ${file.oldPath}`}
          </Text>
        ) : null}
        <Text className="shrink-0" mono numeric size="caption" tone="success">
          {`+${file.additions}`}
        </Text>
        <Text className="shrink-0" mono numeric size="caption" tone="danger">
          {`−${file.deletions}`}
        </Text>
        {heldBack ? (
          <Badge size="sm" variant="outline">
            {heldBack}
          </Badge>
        ) : null}
        <span className="flex-1" />
        <Checkbox
          checked={file.viewed}
          id={viewedId}
          onCheckedChange={(checked) => onViewedChange(checked)}
        />
        <label className="shrink-0" htmlFor={viewedId}>
          <Text size="label">Viewed</Text>
        </label>
        <IconButton label="Open on GitHub" onClick={onOpenGithub}>
          <ExternalLink />
        </IconButton>
      </div>
      {open ? (
        <div className="[contain-intrinsic-size:auto_480px] [content-visibility:auto]">
          {texts ? (
            <FileBody file={file} texts={texts} {...body} />
          ) : (
            <div className="flex flex-col gap-2 p-4">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-4 w-3/5" />
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
