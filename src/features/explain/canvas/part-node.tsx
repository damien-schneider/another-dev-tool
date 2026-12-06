import type { Node, NodeProps } from "@xyflow/react";

import { DiagramItem } from "../blocks/diagram/diagram-block";
import type { DiagramItemData } from "../blocks/diagram/diagram-layout";

export type PartNode = Node<DiagramItemData & { scale: number }, "part">;

/**
 * A part the model names, drawn at `scale` times its diagram size so it stays
 * readable when the stop is zoomed out far enough to span the repository.
 */
export function AtlasPart({ data }: NodeProps<PartNode>) {
  const { scale } = data;
  return (
    <div
      className="origin-top-left"
      style={{
        width: `${100 / scale}%`,
        height: `${100 / scale}%`,
        transform: `scale(${scale})`,
      }}
    >
      <DiagramItem data={data} />
    </div>
  );
}
