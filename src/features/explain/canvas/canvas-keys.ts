import type { KeyboardEvent } from "react";

export type CanvasKey = "next" | "back" | "frame" | "close";

const KEYS: Record<string, CanvasKey> = {
  ArrowRight: "next",
  ArrowLeft: "back",
  f: "frame",
  F: "frame",
  Escape: "close",
};

function typingIn(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select"))
  );
}

/** What a key pressed inside the canvas asks for, if anything. */
export function canvasKey(event: KeyboardEvent): CanvasKey | null {
  if (
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    typingIn(event.target)
  ) {
    return null;
  }
  return KEYS[event.key] ?? null;
}
