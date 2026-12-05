import { createContext, use } from "react";

import type { CodeRef } from "./source/code-ref";

/** What an answer's links and blocks reach: the project they describe, the source pane, and the conversation. */
export interface ExplainSurface {
  project: string;
  openRef: (ref: CodeRef) => void;
  /** Asks a follow-up in this conversation; null while an answer is running. */
  ask: ((text: string) => void) | null;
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
