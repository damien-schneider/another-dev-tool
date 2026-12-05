import {
  type FitBoundsOptions,
  type Rect,
  useOptionsStore,
  useReactFlow,
  useViewportStore,
} from "@xyflow/react";
import { type RefObject, useEffect, useRef, useState } from "react";

/** Long enough to follow the zoom out, pan, zoom in path; short enough to never feel like waiting. */
export const FLIGHT_MS = 700;
const MARGIN = 24;
/** How far the stop card sits from the pane's bottom left corner. */
export const CARD_INSET = 16;
/** A stop never zooms past this: one part or one file still shows its neighbours. */
const MAX_STOP_ZOOM = 1.25;

interface Size {
  width: number;
  height: number;
}

type Padding = NonNullable<FitBoundsOptions["padding"]>;

/**
 * Keeps the focus clear of the stop card. The card holds the bottom left
 * corner, so reserving either its height along the bottom or its width along
 * the left is enough; keep whichever leaves the focus more room.
 */
export function cameraPadding(pane: Size, card: Size | null): Padding {
  const px = (value: number) => `${Math.round(value)}px` as const;
  if (card === null || card.width === 0) {
    return px(MARGIN);
  }
  const besideWidth = pane.width - card.width - CARD_INSET - MARGIN;
  const aboveHeight = pane.height - card.height - CARD_INSET - MARGIN;
  const side = { top: px(MARGIN), right: px(MARGIN) };
  return besideWidth * pane.height >= pane.width * aboveHeight
    ? {
        ...side,
        bottom: px(MARGIN),
        left: px(card.width + CARD_INSET + MARGIN),
      }
    : {
        ...side,
        left: px(MARGIN),
        bottom: px(card.height + CARD_INSET + MARGIN),
      };
}

/** Grows `bounds` around its centre so framing it never zooms past MAX_STOP_ZOOM. */
export function framedBounds(bounds: Rect, pane: Size): Rect {
  const width = Math.max(bounds.width, pane.width / MAX_STOP_ZOOM);
  const height = Math.max(bounds.height, pane.height / MAX_STOP_ZOOM);
  return {
    x: bounds.x - (width - bounds.width) / 2,
    y: bounds.y - (height - bounds.height) / 2,
    width,
    height,
  };
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Flies the camera to each stop and reports which stop has arrived, so marks
 * and card content can appear after the move instead of during it. The move
 * is never awaited: xyflow never settles its promise when the reader
 * interrupts a flight.
 */
export function useWalkthroughCamera({
  stop,
  bounds,
  card,
}: {
  stop: number;
  bounds: Rect;
  card: RefObject<HTMLElement | null>;
}): { arrived: number | null } {
  const { fitBounds } = useReactFlow();
  const hasCamera = useOptionsStore((state) => state.panZoom !== null);
  const width = useViewportStore((state) => state.width);
  const height = useViewportStore((state) => state.height);
  const ready = hasCamera && width > 0 && height > 0;
  const flownTo = useRef<number | null>(null);
  const [arrived, setArrived] = useState<number | null>(null);
  const { x, y, width: boundsWidth, height: boundsHeight } = bounds;

  useEffect(() => {
    if (!ready) {
      setArrived(stop);
      return;
    }
    const moving = flownTo.current !== null && flownTo.current !== stop;
    const duration = moving && !reducedMotion() ? FLIGHT_MS : 0;
    flownTo.current = stop;
    const measured = card.current?.getBoundingClientRect() ?? null;
    fitBounds(
      framedBounds(
        { x, y, width: boundsWidth, height: boundsHeight },
        { width, height }
      ),
      {
        duration,
        interpolate: "smooth",
        padding: cameraPadding({ width, height }, measured),
      }
    );
    if (duration === 0) {
      setArrived(stop);
      return;
    }
    setArrived(null);
    const timer = window.setTimeout(() => setArrived(stop), duration);
    return () => window.clearTimeout(timer);
  }, [
    ready,
    stop,
    x,
    y,
    boundsWidth,
    boundsHeight,
    width,
    height,
    card,
    fitBounds,
  ]);

  return { arrived };
}
