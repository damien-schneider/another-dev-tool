import { describe, expect, it } from "vitest";

import { cameraPadding, framedBounds } from "./use-walkthrough-camera";

describe("cameraPadding", () => {
  const INSET = 16;
  const pane = (width: number, height: number) => ({ width, height });
  const bottomLeft = (
    { height }: { height: number },
    card: { width: number; height: number }
  ) => ({ x: INSET, y: height - INSET - card.height, ...card });
  const topLeft = (size: { width: number; height: number }) => ({
    x: INSET,
    y: INSET,
    ...size,
  });
  const bottomRight = (
    { width, height }: { width: number; height: number },
    size: { width: number; height: number }
  ) => ({
    x: width - INSET - size.width,
    y: height - INSET - size.height,
    ...size,
  });
  const topRight = (
    { width }: { width: number },
    size: { width: number; height: number }
  ) => ({ x: width - INSET - size.width, y: INSET, ...size });

  it("keeps the focus clear of the card on whichever side leaves more room", () => {
    const wide = pane(1200, 800);
    const narrow = pane(600, 800);
    const short = pane(1600, 500);

    expect(
      cameraPadding(wide, [bottomLeft(wide, { width: 448, height: 200 })])
    ).toEqual({ top: "24px", right: "24px", left: "24px", bottom: "240px" });
    expect(
      cameraPadding(narrow, [bottomLeft(narrow, { width: 568, height: 220 })])
    ).toEqual({ top: "24px", right: "24px", left: "24px", bottom: "260px" });
    expect(
      cameraPadding(short, [bottomLeft(short, { width: 448, height: 400 })])
    ).toEqual({ top: "24px", right: "24px", bottom: "24px", left: "488px" });
    expect(cameraPadding(pane(800, 600), [null])).toBe("24px");
  });

  it("also keeps the focus clear of the breadcrumb and the minimap", () => {
    const trail = { width: 460, height: 40 };
    const minimap = { width: 168, height: 112 };
    const desk = pane(1280, 800);
    const strip = pane(1600, 600);

    // A short card: one bottom strip clears both bottom corners.
    expect(
      cameraPadding(desk, [
        bottomLeft(desk, { width: 448, height: 200 }),
        topLeft(trail),
        bottomRight(desk, minimap),
      ])
    ).toEqual({ top: "80px", right: "24px", bottom: "240px", left: "24px" });
    // A tall card goes to the left, where its strip also clears the
    // breadcrumb above it; the minimap then takes a strip on the right.
    expect(
      cameraPadding(strip, [
        bottomLeft(strip, { width: 448, height: 500 }),
        topLeft(trail),
        bottomRight(strip, minimap),
      ])
    ).toEqual({ top: "24px", right: "208px", bottom: "24px", left: "500px" });
  });

  it("clears a narrow pane's full-width card along the bottom, whatever the minimap at the top takes", () => {
    const side = pane(742, 756);

    expect(
      cameraPadding(side, [
        { x: INSET, y: 756 - INSET - 380, width: 742 - 2 * INSET, height: 380 },
        topLeft({ width: 520, height: 34 }),
        topRight(side, { width: 168, height: 112 }),
      ])
      // A strip beside the minimap costs less height than one below it.
    ).toEqual({ top: "74px", right: "208px", bottom: "420px", left: "24px" });
  });
});

describe("framedBounds", () => {
  it("widens a small target around its centre so a stop never zooms in past 1.25", () => {
    expect(
      framedBounds(
        { x: 100, y: 100, width: 180, height: 44 },
        { width: 1000, height: 500 }
      )
    ).toEqual({ x: -210, y: -78, width: 800, height: 400 });
  });

  it("leaves a target that already needs a wide view alone", () => {
    const wide = { x: 0, y: 0, width: 5000, height: 3000 };

    expect(framedBounds(wide, { width: 1000, height: 500 })).toEqual(wide);
  });
});
