import { parseWalkthrough } from "../canvas/walkthrough-spec";
import { type BlockKind, type ParsedBlock, parseShow } from "./block-specs";
import { json } from "./json-fields";

/** Reads a fenced block's source. A walkthrough is JSON Lines, so it never goes through `json`. */
export function parseBlock(
  kind: BlockKind,
  source: string
): ParsedBlock | null {
  if (kind === "walkthrough") {
    const spec = parseWalkthrough(source);
    return spec === null ? null : { kind, spec, source };
  }
  const input = json(source);
  return input === null ? null : parseShow(kind, input);
}
