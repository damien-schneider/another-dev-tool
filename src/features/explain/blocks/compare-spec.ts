import { records, text } from "./json-fields";

const MAX_ROWS = 8;

export interface CompareRowSpec {
  case: string;
  before: string;
  after: string;
}

export interface CompareSpec {
  title: string | null;
  rows: CompareRowSpec[];
}

function compareRow(entry: object): CompareRowSpec | null {
  const label = text(entry, "case");
  const before = text(entry, "before");
  const after = text(entry, "after");
  return label === null || before === null || after === null
    ? null
    : { case: label, before, after };
}

export function parseCompare(input: object): CompareSpec | null {
  const rows = records(input, "rows")
    .map(compareRow)
    .filter((row) => row !== null)
    .slice(0, MAX_ROWS);
  return rows.length === 0 ? null : { title: text(input, "title"), rows };
}
