import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@ctrl-ui/react/ui/sheet";

import { type CodeRef, formatCodeRef } from "../source/code-ref";
import { SourceBody } from "../source/source-pane";

/**
 * Code opened from inside the canvas. It slides over the map instead of
 * replacing it, so closing it lands the reader back on the same stop.
 */
export function CodePeek({
  project,
  codeRef,
  onClose,
}: {
  project: string;
  codeRef: CodeRef | null;
  onClose: () => void;
}) {
  return (
    <Sheet
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open={codeRef !== null}
    >
      <SheetContent
        className="flex w-[min(46rem,90vw)] flex-col"
        closeLabel="Close code"
        side="right"
      >
        {codeRef ? (
          <>
            <SheetHeader>
              <SheetTitle>{formatCodeRef(codeRef)}</SheetTitle>
            </SheetHeader>
            <SheetBody className="flex min-h-0 flex-1 flex-col" padding="none">
              <SourceBody codeRef={codeRef} copy={false} project={project} />
            </SheetBody>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
