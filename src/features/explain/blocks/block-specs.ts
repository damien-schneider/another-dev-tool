import type { WalkthroughSpec } from "../canvas/walkthrough-spec";
import type { CodeRef } from "../source/code-ref";
import { type CompareSpec, parseCompare } from "./compare-spec";
import { type DiagramSpec, parseDiagram } from "./diagram/diagram-spec";
import { flag, number, oneOf, records, ref, text } from "./json-fields";
import { parseSequence, type SequenceSpec } from "./sequence-spec";

export type BlockKind =
  | "diagram"
  | "chart"
  | "files"
  | "steps"
  | "excerpt"
  | "stats"
  | "sequence"
  | "compare"
  | "walkthrough";

/** Kinds written as one JSON object. A walkthrough is JSON Lines instead. */
export type JsonBlockKind = Exclude<BlockKind, "walkthrough">;

const BLOCK_KINDS: readonly BlockKind[] = [
  "diagram",
  "chart",
  "files",
  "steps",
  "excerpt",
  "stats",
  "sequence",
  "compare",
  "walkthrough",
];

const LINE_RANGE = /^(\d+)(?:\s*[-–]\s*(\d+))?$/;

export type ChartType = "bar" | "line" | "area" | "donut";

export interface ChartSeriesSpec {
  key: string;
  label: string;
}

export interface ChartRowSpec {
  x: string;
  values: Map<string, number>;
}

export interface ChartSpec {
  title: string | null;
  caption: string | null;
  type: ChartType;
  x: string;
  series: ChartSeriesSpec[];
  rows: ChartRowSpec[];
  horizontal: boolean;
  stacked: boolean;
  unit: string | null;
}

export type FileChange = "added" | "modified" | "deleted" | "renamed";

export interface FileSpec {
  ref: CodeRef;
  role: string;
  change: FileChange | null;
}

export interface FilesSpec {
  title: string | null;
  files: FileSpec[];
}

export interface StepSpec {
  title: string;
  detail: string | null;
  value: string | null;
  ref: CodeRef | null;
}

export interface StepsSpec {
  title: string | null;
  steps: StepSpec[];
}

export interface LineRange {
  start: number;
  end: number;
}

export interface ExcerptNoteSpec {
  lines: LineRange;
  text: string;
}

export interface ExcerptSpec {
  ref: CodeRef;
  focus: number[];
  notes: ExcerptNoteSpec[];
  note: string | null;
}

export interface StatSpec {
  label: string;
  value: string | number;
  hint: string | null;
}

export interface StatsSpec {
  title: string | null;
  items: StatSpec[];
}

export type ParsedJsonBlock =
  | { kind: "diagram"; spec: DiagramSpec }
  | { kind: "chart"; spec: ChartSpec }
  | { kind: "files"; spec: FilesSpec }
  | { kind: "steps"; spec: StepsSpec }
  | { kind: "excerpt"; spec: ExcerptSpec }
  | { kind: "stats"; spec: StatsSpec }
  | { kind: "sequence"; spec: SequenceSpec }
  | { kind: "compare"; spec: CompareSpec };

export type ParsedBlock =
  | ParsedJsonBlock
  | { kind: "walkthrough"; spec: WalkthroughSpec; source: string };

export function blockKind(language: string | undefined): BlockKind | null {
  const name = language?.trim().toLowerCase();
  return BLOCK_KINDS.find((kind) => kind === name) ?? null;
}

export function keyedByContent<T>(
  items: readonly T[],
  content: (item: T) => string
): { key: string; item: T }[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = content(item);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { key: count === 1 ? base : `${base}#${count}`, item };
  });
}

function parseChart(input: object): ChartSpec | null {
  const x = text(input, "x");
  if (x === null) {
    return null;
  }
  const series: ChartSeriesSpec[] = [];
  for (const entry of records(input, "series")) {
    const key = text(entry, "key");
    if (key !== null && key !== x && !series.some((s) => s.key === key)) {
      series.push({ key, label: text(entry, "label") ?? key });
    }
  }
  const rows: ChartRowSpec[] = [];
  for (const row of records(input, "data")) {
    const label = text(row, x);
    if (label === null) {
      continue;
    }
    const values = new Map<string, number>();
    for (const { key } of series) {
      const value = number(Reflect.get(row, key));
      if (value !== null) {
        values.set(key, value);
      }
    }
    rows.push({ x: label, values });
  }
  const plotted = series.filter(({ key }) =>
    rows.some((row) => row.values.has(key))
  );
  if (plotted.length === 0 || rows.length === 0) {
    return null;
  }
  return {
    title: text(input, "title"),
    caption: text(input, "caption"),
    type: oneOf(text(input, "type"), ["bar", "line", "area", "donut"]) ?? "bar",
    x,
    series: plotted,
    rows,
    horizontal: flag(input, "horizontal"),
    stacked: flag(input, "stacked"),
    unit: text(input, "unit"),
  };
}

function parseFiles(input: object): FilesSpec | null {
  const files: FileSpec[] = [];
  for (const entry of records(input, "files")) {
    const fileRef = ref(entry, "ref") ?? ref(entry, "path");
    if (fileRef === null) {
      continue;
    }
    files.push({
      ref: fileRef,
      role: text(entry, "role") ?? "",
      change: oneOf(text(entry, "change"), [
        "added",
        "modified",
        "deleted",
        "renamed",
      ]),
    });
  }
  return files.length === 0 ? null : { title: text(input, "title"), files };
}

function parseSteps(input: object): StepsSpec | null {
  const steps: StepSpec[] = [];
  for (const entry of records(input, "steps")) {
    const title = text(entry, "title");
    if (title !== null) {
      steps.push({
        title,
        detail: text(entry, "detail"),
        value: text(entry, "value"),
        ref: ref(entry, "ref"),
      });
    }
  }
  return steps.length === 0 ? null : { title: text(input, "title"), steps };
}

function lineRange(value: string): LineRange | null {
  const match = LINE_RANGE.exec(value.trim());
  if (!match) {
    return null;
  }
  const start = Number(match[1]);
  const end = match[2] === undefined ? start : Number(match[2]);
  return start < 1 || end < start || end - start > 500 ? null : { start, end };
}

function lineRanges(value: string | null): LineRange[] {
  return (value ?? "")
    .split(",")
    .map(lineRange)
    .filter((range) => range !== null);
}

function linesIn(ranges: readonly LineRange[]): number[] {
  const lines = new Set<number>();
  for (const { start, end } of ranges) {
    for (let line = start; line <= end; line++) {
      lines.add(line);
    }
  }
  return [...lines].sort((a, b) => a - b);
}

function excerptNotes(input: object): ExcerptNoteSpec[] {
  const notes: ExcerptNoteSpec[] = [];
  for (const entry of records(input, "notes")) {
    const lines = lineRange(text(entry, "lines") ?? "");
    const remark = text(entry, "text");
    if (lines !== null && remark !== null) {
      notes.push({ lines, text: remark });
    }
  }
  return notes;
}

function parseExcerpt(input: object): ExcerptSpec | null {
  const excerptRef = ref(input, "ref");
  if (excerptRef === null) {
    return null;
  }
  const notes = excerptNotes(input);
  return {
    ref: excerptRef,
    focus: linesIn([
      ...lineRanges(text(input, "focus")),
      ...notes.map(({ lines }) => lines),
    ]),
    notes,
    note: text(input, "note"),
  };
}

function parseStats(input: object): StatsSpec | null {
  const items: StatSpec[] = [];
  for (const entry of records(input, "items")) {
    const label = text(entry, "label");
    const raw: unknown = Reflect.get(entry, "value");
    const value =
      typeof raw === "number" && Number.isFinite(raw)
        ? raw
        : text(entry, "value");
    if (label !== null && value !== null) {
      items.push({ label, value, hint: text(entry, "hint") });
    }
  }
  return items.length === 0 ? null : { title: text(input, "title"), items };
}

function block<K extends JsonBlockKind, S>(kind: K, spec: S | null) {
  return spec === null ? null : { kind, spec };
}

/** Reads an already parsed JSON object as a block of `kind`. */
export function parseShow(
  kind: JsonBlockKind,
  input: object
): ParsedJsonBlock | null {
  switch (kind) {
    case "diagram":
      return block(kind, parseDiagram(input));
    case "chart":
      return block(kind, parseChart(input));
    case "files":
      return block(kind, parseFiles(input));
    case "steps":
      return block(kind, parseSteps(input));
    case "excerpt":
      return block(kind, parseExcerpt(input));
    case "stats":
      return block(kind, parseStats(input));
    case "sequence":
      return block(kind, parseSequence(input));
    case "compare":
      return block(kind, parseCompare(input));
    default:
      return null;
  }
}
