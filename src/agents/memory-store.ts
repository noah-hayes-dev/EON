/**
 * EON's own memory: a file-based store of facts, with append, read and supersede.
 *
 * Why this exists: the write-back instruction in the prompt names tools that only a memory plugin
 * provides. On a machine with no such plugin the instruction is inert, and "anything he tells you
 * once is remembered" is a promise with nothing behind it. This module is the floor: a small
 * append-only log under EON's own directory, standard library only, no service, no database, no
 * dependency on a plugin being installed.
 *
 * Design, and the reasons for each part:
 * - Append-only JSONL. Two record kinds: `fact` and `supersede`. Nothing is ever rewritten in
 *   place, so a crash mid-write can lose at most the last line, and the history of what was
 *   believed when stays intact.
 * - A superseded fact is not deleted. It stops being current, and the record says what replaced
 *   it, so "he changed his mind" is distinguishable from "we never knew".
 * - Provenance is required, not optional: every fact carries `source` (user_told or
 *   agent_inference) and `said`, the words it came from. A fact the agent inferred can never look
 *   like something the user said.
 * - Retrieval is plain token overlap with recency as a tie-break. It is deliberately dumb and
 *   local: no embeddings, no model call, nothing that can silently cost money or latency.
 */
import fs from "node:fs";
import path from "node:path";

/**
 * Where a fact came from.
 * - `user_told`: he said it, and `said` quotes him.
 * - `agent_inference`: the agent concluded it, and says so whenever the fact is used.
 * - `recorded`: read out of the memory corpus, which holds his own record and this project's
 *   history. `said` carries the document and heading it came from, not a quotation, and these are
 *   never written to the store: the corpus is the source, and copying it here would fork it.
 */
export type MemoryFactSource = "user_told" | "agent_inference" | "recorded";

export type MemoryFact = {
  id: string;
  subject: string;
  fact: string;
  source: MemoryFactSource;
  /** The words this came from, quoted. Required so provenance survives. */
  said: string;
  at: string;
  superseded_by?: string;
};

type LogRecord =
  | ({ kind: "fact" } & MemoryFact)
  | { kind: "supersede"; target: string; by: string; at: string };

export type MemoryStore = {
  /** Directory holding the log. */
  dir: string;
  /** The log file itself. */
  file: string;
};

const LOG_NAME = "facts.jsonl";

/**
 * Store location: one store for the install, because there is one person.
 *
 * An earlier build of this module partitioned facts per agent id, which is the fleet shape the
 * product came with. EON serves one owner, so there is one file, and who wrote a fact is a property
 * of the fact rather than a directory that decides whether it can be found.
 */
export function memoryStoreFor(stateDir: string): MemoryStore {
  const dir = path.join(stateDir, "memory");
  return { dir, file: path.join(dir, LOG_NAME) };
}

/** Where a per-agent build wrote facts. Read once, so nothing written under it is lost. */
export function legacyMemoryStoreFor(stateDir: string, agentId: string): MemoryStore {
  const dir = path.join(stateDir, "agents", agentId, "memory");
  return { dir, file: path.join(dir, LOG_NAME) };
}

function ensureStore(store: MemoryStore): void {
  fs.mkdirSync(store.dir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(store.file)) {
    fs.writeFileSync(store.file, "", { encoding: "utf-8", mode: 0o600 });
  }
}

function appendRecord(store: MemoryStore, record: LogRecord): void {
  ensureStore(store);
  // One write of one line: a partial write can only truncate the tail, never corrupt earlier lines.
  fs.appendFileSync(store.file, `${JSON.stringify(record)}\n`, { encoding: "utf-8" });
}

function readLog(store: MemoryStore): LogRecord[] {
  if (!fs.existsSync(store.file)) {
    return [];
  }
  const out: LogRecord[] = [];
  for (const line of fs.readFileSync(store.file, { encoding: "utf-8" }).split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    try {
      out.push(JSON.parse(trimmed) as LogRecord);
    } catch {
      // A torn last line from an interrupted write is skipped rather than thrown: the store must
      // stay readable even when the last write was cut off.
    }
  }
  return out;
}

function nextId(now: Date): string {
  // Readable and sortable: f-20261207-020000-abcd. The random tail keeps ids unique when two
  // facts land in the same second.
  const iso = now.toISOString();
  const stamp = `${iso.slice(0, 10).replace(/-/g, "")}-${iso.slice(11, 19).replace(/:/g, "")}`;
  const rand = Math.random().toString(36).slice(2, 6);
  return `f-${stamp}-${rand}`;
}

/** Append a fact. Returns the stored record, including the id needed to supersede it later. */
export function appendMemoryFact(
  store: MemoryStore,
  input: {
    subject: string;
    fact: string;
    source: MemoryFactSource;
    said: string;
    now?: Date;
  },
): MemoryFact {
  const now = input.now ?? new Date();
  const record: MemoryFact = {
    id: nextId(now),
    subject: input.subject.trim(),
    fact: input.fact.trim(),
    source: input.source,
    said: input.said.trim(),
    at: now.toISOString(),
  };
  if (!record.subject || !record.fact) {
    throw new Error("a memory fact needs a subject and a fact");
  }
  if (!record.said) {
    throw new Error("a memory fact needs the words it came from (said)");
  }
  appendRecord(store, { kind: "fact", ...record });
  return record;
}

/** Replace a fact with a new one, keeping the old record and pointing it at its replacement. */
export function supersedeMemoryFact(
  store: MemoryStore,
  target: string,
  input: {
    subject: string;
    fact: string;
    source: MemoryFactSource;
    said: string;
    now?: Date;
  },
): MemoryFact {
  const current = readMemoryFacts(store).find((entry) => entry.id === target);
  if (!current) {
    throw new Error(`no current memory fact with id ${target}`);
  }
  const replacement = appendMemoryFact(store, input);
  appendRecord(store, {
    kind: "supersede",
    target,
    by: replacement.id,
    at: (input.now ?? new Date()).toISOString(),
  });
  return replacement;
}

/** Current facts: everything not superseded, newest first. */
export function readMemoryFacts(store: MemoryStore, options: { limit?: number } = {}): MemoryFact[] {
  const facts: MemoryFact[] = [];
  const superseded = new Set<string>();
  for (const record of readLog(store)) {
    if (record.kind === "supersede") {
      superseded.add(record.target);
    } else {
      const { kind: _kind, ...fact } = record;
      facts.push(fact);
    }
  }
  const current = facts
    .filter((fact) => !superseded.has(fact.id))
    .toSorted((left, right) => right.at.localeCompare(left.at));
  return options.limit ? current.slice(0, options.limit) : current;
}

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((token) => token.length > 1),
  );
}

/**
 * The facts worth putting in front of the agent for this turn.
 *
 * Token overlap with the turn text, recency as the tie-break, and a hard cap so a long memory can
 * never crowd out the conversation. When nothing overlaps, the most recent facts are still
 * returned: an agent that forgets everything unless the wording matches is not remembering.
 */
export function selectRelevantFacts(
  facts: readonly MemoryFact[],
  turnText: string,
  limit = 8,
): MemoryFact[] {
  const query = tokens(turnText ?? "");
  const scored = facts.map((fact, index) => {
    const haystack = tokens(`${fact.subject} ${fact.fact}`);
    let overlap = 0;
    for (const token of query) {
      if (haystack.has(token)) {
        overlap += 1;
      }
    }
    return { fact, overlap, index };
  });
  scored.sort((left, right) => right.overlap - left.overlap || left.index - right.index);
  return scored.slice(0, Math.max(1, limit)).map((entry) => entry.fact);
}

/** Prompt lines for the facts loaded for this turn. Empty when there is nothing to say. */
export function buildMemoryFactsSection(facts: readonly MemoryFact[]): string[] {
  if (facts.length === 0) {
    return [];
  }
  return [
    "## What You Remember",
    "Facts from your own memory store, current as of now. The bracketed id is what memory_save takes as supersede. A fact marked inference is your conclusion, not his words; say so if it matters. A line marked recorded is recalled from the memory corpus, which holds his own record and this project's history, and names the document it came from; it is not a quotation and cannot be superseded.",
    ...facts.map((fact) =>
      fact.source === "recorded"
        ? `- ${fact.subject}: ${fact.fact} (recorded: ${fact.said})`
        : `- [${fact.id}] ${fact.subject}: ${fact.fact}${fact.source === "agent_inference" ? " (your inference)" : ""}`,
    ),
  ];
}
