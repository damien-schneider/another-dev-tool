import type { PrKey } from "@/lib/review-ipc-types";

const OWNER = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})";
const REPO = "[A-Za-z0-9._-]{1,100}";
const URL_SOURCE = `(?:https?://)?((?:[A-Za-z0-9-]+\\.)+[A-Za-z]{2,}(?::\\d+)?)/(${OWNER})/(${REPO})/pull/(\\d+)(?:/[^\\s?#]*)?(?:\\?[^\\s#]*)?(?:#\\S*)?`;
const WHOLE_URL = new RegExp(`^${URL_SOURCE}$`, "i");
const URL_INSIDE = new RegExp(
  `(?:^|[\\s(<])${URL_SOURCE}[.,;:!?)>]*(?=$|\\s)`,
  "i"
);
const SHORTHAND = new RegExp(`^(${OWNER})/(${REPO})#(\\d+)$`);
const WWW = /^www\./;

function toKey(
  host: string,
  owner: string,
  repo: string,
  number: string
): PrKey | null {
  const parsed = Number(number);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }
  return {
    host: host.toLowerCase().replace(WWW, ""),
    owner,
    repo,
    number: parsed,
  };
}

/** The pull request a message is, when the whole message is a link to one or `owner/repo#N`. */
export function parsePrLink(text: string): PrKey | null {
  const trimmed = text.trim();
  const url = WHOLE_URL.exec(trimmed);
  if (url) {
    const [, host = "", owner = "", repo = "", number = ""] = url;
    return toKey(host, owner, repo, number);
  }
  const short = SHORTHAND.exec(trimmed);
  if (short) {
    const [, owner = "", repo = "", number = ""] = short;
    return toKey("github.com", owner, repo, number);
  }
  return null;
}

/** The first pull-request link inside a longer message. */
export function findPrLink(text: string): PrKey | null {
  const url = URL_INSIDE.exec(text);
  if (!url) {
    return null;
  }
  const [, host = "", owner = "", repo = "", number = ""] = url;
  return toKey(host, owner, repo, number);
}

export const prLabel = (key: PrKey) =>
  `${key.owner}/${key.repo} #${key.number}`;

export const samePr = (a: PrKey | null, b: PrKey | null) =>
  a !== null &&
  b !== null &&
  a.host === b.host &&
  a.owner.toLowerCase() === b.owner.toLowerCase() &&
  a.repo.toLowerCase() === b.repo.toLowerCase() &&
  a.number === b.number;
