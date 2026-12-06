import { useEffect, useState } from "react";

import type { Atlas } from "@/lib/explain-ipc-types";
import { explainAtlas, toIpcError } from "@/lib/ipc";

export type AtlasState =
  | { status: "loading" }
  | { status: "ready"; atlas: Atlas }
  | { status: "failed"; message: string; retryable: boolean };

const LOADING: AtlasState = { status: "loading" };

/**
 * The project's files, read once each time a map opens so it matches the
 * checkout, and again only when the reader retries after a failure.
 */
export function useAtlas(project: string): {
  state: AtlasState;
  retry: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const key = `${project}\n${attempt}`;
  const [loaded, setLoaded] = useState<{ key: string; state: AtlasState }>({
    key: "",
    state: LOADING,
  });

  useEffect(() => {
    let active = true;
    explainAtlas(project).then(
      (atlas) => {
        if (active) {
          setLoaded({ key, state: { status: "ready", atlas } });
        }
      },
      (error: unknown) => {
        if (active) {
          const { message, code } = toIpcError(error);
          setLoaded({
            key,
            state: {
              status: "failed",
              message,
              retryable: code !== "not_found",
            },
          });
        }
      }
    );
    return () => {
      active = false;
    };
  }, [project, key]);

  return {
    state: loaded.key === key ? loaded.state : LOADING,
    retry: () => setAttempt((count) => count + 1),
  };
}
