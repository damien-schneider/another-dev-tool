import { describe, expect, it } from "vitest";

import { findPrLink, parsePrLink } from "./pr-link";

const REACT = {
  host: "github.com",
  owner: "facebook",
  repo: "react",
  number: 38_401,
};

describe("parsePrLink", () => {
  it.each([
    ["https://github.com/facebook/react/pull/38401", REACT],
    ["github.com/facebook/react/pull/38401/files", REACT],
    [
      "  https://www.github.com/facebook/react/pull/38401#discussion_r1  ",
      REACT,
    ],
    ["https://github.com/facebook/react/pull/38401/files?w=1", REACT],
    ["facebook/react#38401", REACT],
    [
      "https://git.acme.io/shop/web.app/pull/7",
      { host: "git.acme.io", owner: "shop", repo: "web.app", number: 7 },
    ],
  ])("reads %s as the pull request it links to", (text, key) => {
    expect(parsePrLink(text)).toEqual(key);
  });

  it.each([
    "https://github.com/facebook/react/issues/38401",
    "https://github.com/facebook/react/pull/0",
    "look at https://github.com/facebook/react/pull/38401",
    "facebook/react#next",
    "https://github.com/facebook/react",
  ])("does not read %s as a pull request on its own", (text) => {
    expect(parsePrLink(text)).toBeNull();
  });
});

describe("findPrLink", () => {
  it.each([
    "could you check https://github.com/facebook/react/pull/38401, please",
    "(https://github.com/facebook/react/pull/38401)",
    "https://github.com/facebook/react/pull/38401 broke the build",
  ])("finds the pull request inside %s", (text) => {
    expect(findPrLink(text)).toEqual(REACT);
  });

  it("finds nothing in a message without a pull request link", () => {
    expect(
      findPrLink("see https://github.com/facebook/react/issues/38401")
    ).toBeNull();
  });
});
