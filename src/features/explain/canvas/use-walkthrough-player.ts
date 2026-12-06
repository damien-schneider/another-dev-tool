import { useState } from "react";

/**
 * Where the reader is in a walkthrough: one stop at a time, then the free
 * map once they choose to explore after the last stop.
 */
export function useWalkthroughPlayer(count: number) {
  const [chosen, setChosen] = useState(0);
  const [exploring, setExploring] = useState(false);
  const index = Math.min(chosen, Math.max(0, count - 1));

  return {
    index,
    exploring,
    next: () => {
      if (index < count - 1) {
        setChosen(index + 1);
      } else if (count > 0) {
        setExploring(true);
      }
    },
    back: () => {
      if (exploring) {
        setExploring(false);
      } else {
        setChosen(Math.max(0, index - 1));
      }
    },
    replay: () => {
      setExploring(false);
      setChosen(0);
    },
  };
}
