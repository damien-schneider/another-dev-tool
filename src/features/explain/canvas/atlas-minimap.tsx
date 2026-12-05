import { useViewportStore } from "@xyflow/react";
import { type Ref, useMemo } from "react";

import type { AtlasLayout, Rect } from "./atlas-layout";

const MAP_WIDTH = 168;
const MAX_HEIGHT = 112;
/** Enough boxes to read the repository's shape; more would only add noise. */
const MAX_BOXES = 400;

/**
 * The whole repository at a glance, drawn from the full layout rather than
 * the culled canvas, with the focus and the visible area on top.
 */
export function AtlasMinimap({
  layout,
  focus,
  ref,
}: {
  layout: AtlasLayout;
  focus: Rect;
  ref?: Ref<SVGSVGElement>;
}) {
  const { root } = layout;
  const scale = Math.min(MAP_WIDTH / root.width, MAX_HEIGHT / root.height);
  const width = Math.max(1, Math.round(root.width * scale));
  const height = Math.max(1, Math.round(root.height * scale));

  const areas = useMemo(
    () =>
      [...layout.boxes.values()]
        .filter(({ depth }) => depth === 1 || depth === 2)
        .slice(0, MAX_BOXES),
    [layout]
  );

  const panX = useViewportStore((state) => state.transform[0]);
  const panY = useViewportStore((state) => state.transform[1]);
  const zoom = useViewportStore((state) => state.transform[2]);
  const paneWidth = useViewportStore((state) => state.width);
  const paneHeight = useViewportStore((state) => state.height);
  const view = {
    x: -panX / zoom,
    y: -panY / zoom,
    width: paneWidth / zoom,
    height: paneHeight / zoom,
  };

  const rect = (box: Rect) => ({
    x: (box.x - root.x) * scale,
    y: (box.y - root.y) * scale,
    width: Math.max(1, box.width * scale),
    height: Math.max(1, box.height * scale),
  });

  return (
    <svg
      aria-hidden="true"
      className="bg-card border-border block rounded-md border shadow-sm"
      data-slot="atlas-minimap"
      height={height}
      ref={ref}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
    >
      {areas.map((box) => (
        <rect
          className={
            box.depth === 1
              ? "fill-muted stroke-border"
              : "stroke-border fill-none"
          }
          key={box.path}
          strokeWidth={0.5}
          {...rect(box)}
        />
      ))}
      <rect
        className="fill-primary/25 stroke-primary"
        strokeWidth={1}
        {...rect(focus)}
      />
      <rect
        className="stroke-foreground fill-none"
        strokeDasharray="2 2"
        strokeWidth={1}
        {...rect(view)}
      />
    </svg>
  );
}
