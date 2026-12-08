/**
 * Turn-start loading for EON's own memory store.
 *
 * Why this exists: the store is only worth having if the fact written in one turn is in front of
 * the agent in the next one. The prompt builder is synchronous, so the read has to happen before
 * assembly and be handed in as prepared facts.
 *
 * Failure is contained. A missing, unreadable, or half-written store must never take a turn down:
 * the agent without memory still answers, and the next turn may read the store fine. The only
 * thing lost is this turn's recall.
 */
import {
  legacyMemoryStoreFor,
  memoryStoreFor,
  readMemoryFacts,
  selectRelevantFacts,
  type MemoryFact,
} from "./memory-store.js";

export type PrepareTurnMemoryFactsParams = {
  /** EON state directory; the store lives under agents/<agentId>/memory. */
  stateDir: string;
  agentId: string;
  /** The turn's prompt text, used to rank facts. Absent means "most recent". */
  turnText?: string;
  /** False for minimal prompts and raw model runs. */
  enabled?: boolean;
  /** Hard cap on facts rendered into the prompt. */
  limit?: number;
};

/** How many facts the store is asked for before ranking; older ones are out of reach this turn. */
const CANDIDATE_LIMIT = 500;

export function prepareTurnMemoryFacts(params: PrepareTurnMemoryFactsParams): MemoryFact[] {
  if (params.enabled === false) {
    return [];
  }
  const agentId = params.agentId?.trim();
  const stateDir = params.stateDir?.trim();
  if (!agentId || !stateDir) {
    return [];
  }
  try {
    let facts = readMemoryFacts(memoryStoreFor(stateDir), { limit: CANDIDATE_LIMIT });
    if (facts.length === 0) {
      // One read of the per-agent location a previous build wrote, so a fact stored then still
      // comes back. Nothing writes there any more.
      facts = readMemoryFacts(legacyMemoryStoreFor(stateDir, agentId), { limit: CANDIDATE_LIMIT });
    }
    if (facts.length === 0) {
      return [];
    }
    return selectRelevantFacts(facts, params.turnText ?? "", params.limit ?? 8);
  } catch {
    return [];
  }
}
