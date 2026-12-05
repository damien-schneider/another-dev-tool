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
  Math.max(0, pane.width - reserve.left - reserve.right) *
  Math.max(0, pane.height - reserve.top - reserve.bottom);

/** The two ways to keep one widget clear: a strip along its nearest side, or along its nearest end. */
function strips(pane: Size, widget: Rect): Partial<Reserve>[] {
  if (widget.width === 0 || widget.height === 0) {
    return [{}];
  }
  const side =
    widget.x + widget.width / 2 < pane.width / 2
      ? { left: widget.x + widget.width + MARGIN }
      : { right: pane.width - widget.x + MARGIN };
  const end =
    widget.y + widget.height / 2 < pane.height / 2
      ? { top: widget.y + widget.height + MARGIN }
      : { bottom: pane.height - widget.y + MARGIN };
  return [side, end];
}

const widest = (kept: Partial<Reserve>, next: Partial<Reserve>): Reserve => ({
  top: Math.max(kept.top ?? MARGIN, next.top ?? MARGIN),
  right: Math.max(kept.right ?? MARGIN, next.right ?? MARGIN),
  bottom: Math.max(kept.bottom ?? MARGIN, next.bottom ?? MARGIN),
  left: Math.max(kept.left ?? MARGIN, next.left ?? MARGIN),
});

/**
 * Keeps the focus clear of everything drawn over the map: the breadcrumb,
 * the stop card and the minimap, wherever the pane's width put them. Each
 * widget can be cleared along its side or along its end; keep the
 * combination that leaves the focus most room. Widgets are in pane pixels.
 */
export function cameraPadding(
  pane: Size,
  widgets: readonly (Rect | null)[]
): Padding {
  const px = (value: number) => `${Math.round(value)}px` as const;
  const shown = widgets.filter((widget): widget is Rect => widget !== null);
  if (shown.length === 0) {
    return px(MARGIN);
  }
  const reserves = shown.reduce<Reserve[]>(
    (combos, widget) =>
      combos.flatMap((combo) =>
        strips(pane, widget).map((strip) => widest(combo, strip))
      ),
    [widest({}, {})]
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

/** A short correction, not a second flight. */
const REFRAME_MS = 200;

/**
 * Calls `onResize` when any widget changes size after it first appears. The
 * widgets can swap elements (the card folds into a bar), so every render
 * observes whatever they hold now.
 */
function useWidgetResize(
  widgets: readonly RefObject<Element | null>[],
  onResize: () => void
) {
  const latest = useRef(onResize);
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    latest.current = onResize;
  });
  useEffect(() => {
    const sizes = new WeakMap<Element, string>();
    const watch = new ResizeObserver((entries) => {
      let grown = false;
      for (const { target, contentRect } of entries) {
        const size = `${Math.round(contentRect.width)}x${Math.round(contentRect.height)}`;
        grown ||= sizes.has(target) && sizes.get(target) !== size;
        sizes.set(target, size);
      }
      if (grown) {
        latest.current();
      }
    });
    observer.current = watch;
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    for (const widget of widgets) {
      if (widget.current !== null) {
        observer.current?.observe(widget.current);
      }
    }
  });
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
  pane,
  widgets,
  follow,
}: {
  stop: number;
  bounds: Rect;
  /**
   * While true the stop stays framed when a widget changes size, such as the
   * card growing once its code loads. False once the map is the reader's.
   */
  follow: boolean;
  /** The element the map fills, which the widgets are measured against. */
  pane: RefObject<Element | null>;
  /** Everything drawn over the map that the focus must stay clear of. */
  widgets: readonly RefObject<Element | null>[];
}): { arrived: number | null; frame: (target: Rect) => void } {
  const { fitBounds } = useReactFlow();
  const hasCamera = useOptionsStore((state) => state.panZoom !== null);
  const width = useViewportStore((state) => state.width);
  const height = useViewportStore((state) => state.height);
  const ready = hasCamera && width > 0 && height > 0;
  const flownTo = useRef<number | null>(null);
  const framed = useRef<Rect | null>(null);
  const [arrived, setArrived] = useState<number | null>(null);
  const { x, y, width: boundsWidth, height: boundsHeight } = bounds;

  const fly = useCallback(
    (target: Rect, duration: number) => {
      const origin = pane.current?.getBoundingClientRect();
      const measure = (element: RefObject<Element | null>): Rect | null => {
        const box = element.current?.getBoundingClientRect();
        return box && origin
          ? {
              x: box.left - origin.left,
              y: box.top - origin.top,
              width: box.width,
              height: box.height,
            }
          : null;
      };
      fitBounds(framedBounds(target, { width, height }), {
        duration,
        interpolate: "smooth",
        padding: cameraPadding({ width, height }, widgets.map(measure)),
      });
    },
    [fitBounds, width, height, pane, widgets]
  );

  useEffect(() => {
    if (!ready) {
      setArrived(stop);
      return;
    }
    const moving = flownTo.current !== null && flownTo.current !== stop;
    const duration = moving && !reducedMotion() ? FLIGHT_MS : 0;
    flownTo.current = stop;
    framed.current = { x, y, width: boundsWidth, height: boundsHeight };
    fly(framed.current, duration);
    if (duration === 0) {
      setArrived(stop);
      return;
    }
    setArrived(null);
    const timer = window.setTimeout(() => setArrived(stop), duration);
    return () => window.clearTimeout(timer);
  }, [ready, stop, x, y, boundsWidth, boundsHeight, fly]);

  useWidgetResize(widgets, () => {
    if (ready && follow && framed.current !== null) {
      fly(framed.current, reducedMotion() ? 0 : REFRAME_MS);
    }
  });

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
