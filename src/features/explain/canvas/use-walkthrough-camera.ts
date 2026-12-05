import {
  type FitBoundsOptions,
  type Rect,
  useOptionsStore,
  useReactFlow,
  useViewportStore,
} from "@xyflow/react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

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

interface Reserve {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const roomLeft = (pane: Size, reserve: Reserve) =>
  (pane.width - reserve.left - reserve.right) *
  (pane.height - reserve.top - reserve.bottom);

/** The ways to keep a corner widget clear: a strip along its side, or along the bottom. */
function cornerReserves(
  widget: Size | null,
  side: "left" | "right"
): Partial<Reserve>[] {
  if (widget === null || widget.width === 0) {
    return [{}];
  }
  return [
    { [side]: widget.width + CARD_INSET + MARGIN },
    { bottom: widget.height + CARD_INSET + MARGIN },
  ];
}

/**
 * Keeps the focus clear of everything drawn over the map: the breadcrumb
 * along the top, the stop card in the bottom left corner and the minimap in
 * the bottom right. Each corner can be cleared along its side or along the
 * bottom; keep the combination that leaves the focus most room.
 */
export function cameraPadding(
  pane: Size,
  card: Size | null,
  chrome: { trail?: Size | null; minimap?: Size | null } = {}
): Padding {
  const px = (value: number) => `${Math.round(value)}px` as const;
  const { trail = null, minimap = null } = chrome;
  if (card === null && trail === null && minimap === null) {
    return px(MARGIN);
  }
  const top = MARGIN + (trail === null ? 0 : trail.height + CARD_INSET);
  const reserves = cornerReserves(card, "left").flatMap((forCard) =>
    cornerReserves(minimap, "right").map((forMap) => ({
      top,
      left: forCard.left ?? MARGIN,
      right: forMap.right ?? MARGIN,
      bottom: Math.max(forCard.bottom ?? MARGIN, forMap.bottom ?? MARGIN),
    }))
  );
  const best = reserves.reduce((kept, next) =>
    roomLeft(pane, next) > roomLeft(pane, kept) ? next : kept
  );
  return {
    top: px(best.top),
    right: px(best.right),
    bottom: px(best.bottom),
    left: px(best.left),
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

/** Roughly what the card and the breadcrumb take from the pane. */
const CARD_ROOM = 480;
const TOP_ROOM = 64;

/** About the zoom a stop framing `bounds` lands at, before the card is measured. */
export function expectedZoom(bounds: Rect, pane: Size): number {
  const width = Math.max(pane.width / 2, pane.width - CARD_ROOM);
  const height = pane.height - TOP_ROOM - MARGIN;
  return Math.min(
    MAX_STOP_ZOOM,
    width / Math.max(1, bounds.width),
    height / Math.max(1, bounds.height)
  );
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Flies the camera to each stop and reports which stop has arrived, so marks
 * and card content can appear after the move instead of during it. `frame`
 * flies anywhere else, for the reader's own moves. No move is ever awaited:
 * xyflow never settles its promise when the reader interrupts a flight.
 */
export function useWalkthroughCamera({
  stop,
  bounds,
  card,
  trail,
  minimap,
}: {
  stop: number;
  bounds: Rect;
  card: RefObject<Element | null>;
  trail: RefObject<Element | null>;
  minimap: RefObject<Element | null>;
}): { arrived: number | null; frame: (target: Rect) => void } {
  const { fitBounds } = useReactFlow();
  const hasCamera = useOptionsStore((state) => state.panZoom !== null);
  const width = useViewportStore((state) => state.width);
  const height = useViewportStore((state) => state.height);
  const ready = hasCamera && width > 0 && height > 0;
  const flownTo = useRef<number | null>(null);
  const [arrived, setArrived] = useState<number | null>(null);
  const { x, y, width: boundsWidth, height: boundsHeight } = bounds;

  const fly = useCallback(
    (target: Rect, duration: number) => {
      const measure = (element: RefObject<Element | null>) =>
        element.current?.getBoundingClientRect() ?? null;
      fitBounds(framedBounds(target, { width, height }), {
        duration,
        interpolate: "smooth",
        padding: cameraPadding({ width, height }, measure(card), {
          trail: measure(trail),
          minimap: measure(minimap),
        }),
      });
    },
    [fitBounds, width, height, card, trail, minimap]
  );

  useEffect(() => {
    if (!ready) {
      setArrived(stop);
      return;
    }
    const moving = flownTo.current !== null && flownTo.current !== stop;
    const duration = moving && !reducedMotion() ? FLIGHT_MS : 0;
    flownTo.current = stop;
    fly({ x, y, width: boundsWidth, height: boundsHeight }, duration);
    if (duration === 0) {
      setArrived(stop);
      return;
    }
    setArrived(null);
    const timer = window.setTimeout(() => setArrived(stop), duration);
    return () => window.clearTimeout(timer);
  }, [ready, stop, x, y, boundsWidth, boundsHeight, fly]);

  const frame = useCallback(
    (target: Rect) => {
      if (ready) {
        fly(target, reducedMotion() ? 0 : FLIGHT_MS);
      }
    },
    [ready, fly]
  );

  return { arrived, frame };
}
