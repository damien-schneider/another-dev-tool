import { Button } from "@ctrl-ui/react/ui/button";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

import { WalkthroughMap } from "../../canvas/walkthrough-map";
import type { ReviewCanvas } from "./use-review-canvas";

/**
 * The diff panel, with a walkthrough laid over it while one plays. The diff
 * stays mounted underneath, so going back finds it where the reader left it.
 */
export function ReviewCanvasPanel({
  canvas,
  children,
}: {
  canvas: ReviewCanvas;
  children: ReactNode;
}) {
  const { source, project } = canvas;
  const playing = source !== null && project !== null;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col" inert={playing}>
        {children}
      </div>
      {source !== null && project !== null ? (
        <div className="bg-background absolute inset-0 z-10 flex flex-col">
          <div className="border-border flex shrink-0 items-center border-b px-2 py-1.5">
            <Button onClick={canvas.close} size="sm" variant="ghost">
              <ArrowLeft aria-hidden="true" />
              Back to diff
            </Button>
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <WalkthroughMap
              changes={canvas.changes}
              ghosts={canvas.ghosts}
              onClose={canvas.close}
              project={project}
              source={source}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
