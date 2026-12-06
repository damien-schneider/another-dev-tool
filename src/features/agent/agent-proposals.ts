import { useCallback, useState } from "react";

import type { AgentProposal } from "@/lib/agent-ipc-types";
import type { Tagged } from "./agent-view";

/** A move and an edit of the same file are two suggestions, each saved or dismissed on its own. */
export const sameChange = (a: AgentProposal, b: AgentProposal) =>
  a.kind === b.kind && a.path === b.path;

/**
 * The agent drafts a moved file at its old place, so once a move lands what is
 * left would miss it. No index id either: the file is found by its new path.
 */
export function afterSaving(
  proposals: AgentProposal[],
  saved: AgentProposal
): AgentProposal[] {
  const left = proposals.filter((proposal) => !sameChange(proposal, saved));
  const { path: from, to } = saved;
  if (saved.kind !== "move" || to === null) {
    return left;
  }
  return left.map((proposal) => {
    const under =
      proposal.path === from || proposal.path.startsWith(`${from}/`);
    return under
      ? {
          ...proposal,
          fileId: null,
          path: to + proposal.path.slice(from.length),
        }
      : proposal;
  });
}

/** The suggestions a conversation shows, until each is saved or dismissed. */
export function useAgentProposals() {
  const [proposals, setProposals] = useState<Tagged<AgentProposal[]> | null>(
    null
  );
  const update = useCallback(
    (change: (current: AgentProposal[]) => AgentProposal[]) =>
      setProposals(
        (current) => current && { ...current, value: change(current.value) }
      ),
    []
  );
  const dismissProposal = useCallback(
    (dismissed: AgentProposal) =>
      update((current) =>
        current.filter((proposal) => !sameChange(proposal, dismissed))
      ),
    [update]
  );
  const proposalSaved = useCallback(
    (saved: AgentProposal) => update((current) => afterSaving(current, saved)),
    [update]
  );
  return { proposals, setProposals, dismissProposal, proposalSaved };
}
