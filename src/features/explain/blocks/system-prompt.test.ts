import { describe, expect, it } from "vitest";

import explainerPrompt from "../../../../src-tauri/src/explain/prompts/system.md?raw";
import { blockKind } from "./block-specs";
import { parseBlock } from "./parse-block";

const FENCE = /```(\w+)\n([\s\S]*?)\n```/g;
const WALKTHROUGH = /```walkthrough\n([\s\S]*?)\n```/;

describe("the explainer's system prompt", () => {
  it("teaches every visual block, each in a form the app renders", () => {
    const examples = [...explainerPrompt.matchAll(FENCE)].map(
      ([, language, body = ""]) => ({ kind: blockKind(language), body })
    );

    expect(new Set(examples.map(({ kind }) => kind))).toEqual(
      new Set([
        "diagram",
        "steps",
        "sequence",
        "excerpt",
        "files",
        "chart",
        "stats",
        "compare",
        "walkthrough",
      ])
    );
    for (const { kind, body } of examples) {
      expect(kind && parseBlock(kind, body)).not.toBeNull();
    }
  });

  it("teaches a walkthrough the app reads whole, line by line", () => {
    const [, body = ""] = WALKTHROUGH.exec(explainerPrompt) ?? [null, ""];
    const lines = body.split("\n");
    const parsed = parseBlock("walkthrough", body);

    expect(parsed?.kind).toBe("walkthrough");
    if (parsed?.kind !== "walkthrough") {
      return;
    }
    const { spec } = parsed;
    const count = (key: string) =>
      lines.filter((line) => line.startsWith(`{"${key}"`)).length;
    expect(spec.headline).not.toBeNull();
    expect(spec.nodes).toHaveLength(count("node"));
    expect(spec.edges).toHaveLength(count("edge"));
    expect(spec.stops).toHaveLength(count("stop"));
    expect(spec.stops.filter((stop) => stop.show !== null)).toHaveLength(
      lines.filter((line) => line.includes('"show"')).length
    );
    expect(spec.stops.some((stop) => stop.show?.kind === "compare")).toBe(true);
  });
});
