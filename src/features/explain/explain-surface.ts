import { createContext, use } from "react";

import type { CodeRef } from "./source/code-ref";

/** What an answer's links and blocks reach: the project they describe, the source pane, the map, and the conversation. */
export interface ExplainSurface {
  project: string;
  openRef: (ref: CodeRef) => void;
  /** Asks a follow-up in this conversation; null while an answer is running. */
  ask: ((text: string) => void) | null;
  /** Plays a walkthrough block, given its source, on the map of the project. */
  openWalkthrough: (source: string) => void;
}

export const ExplainSurfaceContext = createContext<ExplainSurface | null>(null);

export function useExplainSurface(): ExplainSurface {
  const surface = use(ExplainSurfaceContext);
  if (surface === null) {
    throw new Error(
      "useExplainSurface needs an ExplainSurfaceContext above it"
    );
  }
  return surface;
}
