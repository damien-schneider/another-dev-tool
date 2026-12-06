import { openUrl } from "@tauri-apps/plugin-opener";

import type { CodeSelection, PrKey } from "@/lib/review-ipc-types";

import { parseCodeRef } from "../source/code-ref";

const CODE_SPAN = /`([^`\n]+)`/g;

async function sha256(text: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text)
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function lineSpan(selection: CodeSelection) {
  const added = selection.lines.flatMap((line) =>
    line.new === undefined ? [] : [line.new]
  );
  const side = added.length > 0 ? "R" : "L";
  const numbers =
    added.length > 0
      ? added
      : selection.lines.flatMap((line) =>
          line.old === undefined ? [] : [line.old]
        );
  const first = Math.min(...numbers);
  const last = Math.max(...numbers);
  return first === last ? `${side}${first}` : `${side}${first}-${side}${last}`;
}

/** Opens the file in the pull request's "Files changed" tab, at the selected lines when given. */
export async function openOnGithub(
  pullUrl: string,
  path: string,
  selection?: CodeSelection
) {
  const lines =
    selection && selection.lines.length > 0 ? lineSpan(selection) : "";
  await openUrl(`${pullUrl}/files#diff-${await sha256(path)}${lines}`);
}

/** An answer as GitHub shows it: cited files become links to those lines at the reviewed head. */
export function forGithub(text: string, key: PrKey, head: string) {
  const blob = `https://${key.host}/${key.owner}/${key.repo}/blob/${head}`;
  return text.replace(CODE_SPAN, (span, inner: string) => {
    const ref = parseCodeRef(inner);
    if (!ref) {
      return span;
    }
    const lines =
      ref.start === null
        ? ""
        : `#L${ref.start}${ref.end === null ? "" : `-L${ref.end}`}`;
    return `[\`${inner}\`](${blob}/${ref.path}${lines})`;
  });
}
