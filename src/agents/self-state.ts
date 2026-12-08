/**
 * What EON is doing, what it just did, and what it has not finished.
 *
 * Why this exists: a turn starts with no memory of the turn before it beyond the transcript, so the
 * agent reconstructs what it was doing from what it can see, and reconstruction is where "I am
 * nearly done" comes from when nothing was nearly done. The fix is not more prompt text. It is a
 * small record the agent writes as it works, read back at the start of the next turn, so what it is
 * in the middle of is a fact rather than a guess.
 *
 * Shape, and why each part is like this:
 * - Append-only JSONL, same as the memory store, for the same reason: a crash mid-write costs the
 *   last line and never the history. The state a turn reads is a projection over that journal, so
 *   there is one write path and no second copy to fall out of step.
 * - Every action carries an expectation and a result. An action without an expectation cannot be
 *   checked, and an action without a check cannot honestly be called done.
 * - The honesty rule lives in code, not in the prompt: recording an action as `worked` without
 *   saying what established it downgrades it to `unknown` and keeps the reason. A prompt line can be
 *   ignored; a downgrade at write time cannot.
 * - Open loops are explicit. Anything started and not finished is a loop, and a loop that is not
 *   written down is the thing that gets silently dropped.
 */
import fs from "node:fs";
import path from "node:path";

export type SelfActionOutcome = "worked" | "failed" | "unknown";

export type SelfAction = {
  id: string;
  at: string;
  /** What it was doing, in one line. */
  doing: string;
  /** What it expected to happen. */
  expected: string;
  /** What actually happened. */
  result: string;
  outcome: SelfActionOutcome;
  /** The check that established the result: a command, a URL, a file read. */
  verifiedBy?: string;
};

export type SelfOpenLoop = { id: string; text: string; at: string };

export type SelfReport = { at: string; lines: string[]; delivered: boolean };

export type SelfState = {
  task?: { id: string; text: string; startedAt: string };
  /** Newest last. */
  actions: SelfAction[];
  openLoops: SelfOpenLoop[];
  lastReport?: SelfReport;
};

export type SelfStateStore = { dir: string; journal: string };

const JOURNAL_NAME = "journal.jsonl";

/** The self directory sits beside the memory store, under the same state dir. */
export function selfStateStore(stateDir: string): SelfStateStore {
  const dir = path.join(stateDir, "self");
  return { dir, journal: path.join(dir, JOURNAL_NAME) };
}

type JournalRecord =
  | { kind: "task_begin"; at: string; id: string; text: string }
  | { kind: "task_end"; at: string; id: string }
  | { kind: "action"; at: string; action: SelfAction }
  | { kind: "loop_open"; at: string; id: string; text: string }
  | { kind: "loop_close"; at: string; id: string }
  | { kind: "report"; at: string; report: SelfReport };

function append(store: SelfStateStore, record: JournalRecord): void {
  fs.mkdirSync(store.dir, { recursive: true, mode: 0o700 });
  fs.appendFileSync(store.journal, `${JSON.stringify(record)}\n`, { mode: 0o600 });
}

function nextId(prefix: string, at: string): string {
  return `${prefix}-${at.replace(/[^0-9]/gu, "").slice(0, 17)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Read the journal and fold it into the current state.
 *
 * A record that does not parse is skipped: a half-written line costs one action, not the turn. The
 * fold reads the whole file because it is small by design (it holds a session's work, not a life's),
 * and `maxRecords` bounds how much of a very long journal is considered.
 */
export function readSelfState(
  store: SelfStateStore,
  options: { maxRecords?: number } = {},
): SelfState {
  const maxRecords = Math.max(1, options.maxRecords ?? 400);
  let text: string;
  try {
    text = fs.readFileSync(store.journal, "utf8");
  } catch {
    return { actions: [], openLoops: [] };
  }
  const lines = text.split("\n").filter((line) => line.trim().length > 0);
  const recent = lines.slice(-maxRecords);
  const state: SelfState = { actions: [], openLoops: [] };
  const loops = new Map<string, SelfOpenLoop>();
  for (const line of recent) {
    let record: JournalRecord;
    try {
      record = JSON.parse(line) as JournalRecord;
    } catch {
      continue;
    }
    switch (record.kind) {
      case "task_begin":
        state.task = { id: record.id, text: record.text, startedAt: record.at };
        break;
      case "task_end":
        if (state.task?.id === record.id) {
          state.task = undefined;
        }
        break;
      case "action":
        state.actions.push(record.action);
        break;
      case "loop_open":
        loops.set(record.id, { id: record.id, text: record.text, at: record.at });
        break;
      case "loop_close":
        loops.delete(record.id);
        break;
      case "report":
        state.lastReport = record.report;
        break;
    }
  }
  state.actions = state.actions.slice(-50);
  state.openLoops = [...loops.values()];
  return state;
}

/** Start a task. A second begin replaces the first: there is one thing being worked on at a time. */
export function beginTask(store: SelfStateStore, text: string, at = new Date().toISOString()): string {
  const id = nextId("task", at);
  append(store, { kind: "task_begin", at, id, text: text.trim() });
  return id;
}

export function endTask(store: SelfStateStore, id?: string, at = new Date().toISOString()): void {
  const current = id ?? readSelfState(store).task?.id;
  if (!current) {
    return;
  }
  append(store, { kind: "task_end", at, id: current });
}

export type RecordActionInput = {
  doing: string;
  expected: string;
  result: string;
  outcome: SelfActionOutcome;
  verifiedBy?: string;
  at?: string;
};

/**
 * Record one action with its expectation and its outcome.
 *
 * `worked` without a stated check is not accepted as `worked`. It is stored as `unknown` with the
 * reason in `verifiedBy`, so the next turn reads an honest history instead of a confident one.
 */
export function recordAction(store: SelfStateStore, input: RecordActionInput): SelfAction {
  const at = input.at ?? new Date().toISOString();
  const verifiedBy = input.verifiedBy?.trim();
  let outcome = input.outcome;
  let note = verifiedBy;
  if (outcome === "worked" && !verifiedBy) {
    outcome = "unknown";
    note = "no check was recorded, so this is not a verified success";
  }
  const action: SelfAction = {
    id: nextId("act", at),
    at,
    doing: input.doing.trim(),
    expected: input.expected.trim(),
    result: input.result.trim(),
    outcome,
    ...(note ? { verifiedBy: note } : {}),
  };
  append(store, { kind: "action", at, action });
  return action;
}

export function openLoop(store: SelfStateStore, text: string, at = new Date().toISOString()): string {
  const id = nextId("loop", at);
  append(store, { kind: "loop_open", at, id, text: text.trim() });
  return id;
}

export function closeLoop(store: SelfStateStore, id: string, at = new Date().toISOString()): void {
  append(store, { kind: "loop_close", at, id });
}

export function recordReport(
  store: SelfStateStore,
  lines: readonly string[],
  delivered: boolean,
  at = new Date().toISOString(),
): void {
  append(store, { kind: "report", at, report: { at, lines: [...lines], delivered } });
}

function minutesSince(iso: string, now: number): number | undefined {
  const started = Date.parse(iso);
  if (Number.isNaN(started)) {
    return undefined;
  }
  return Math.max(0, Math.round((now - started) / 60_000));
}

const OUTCOME_WORD: Record<SelfActionOutcome, string> = {
  worked: "worked",
  failed: "failed",
  unknown: "unverified",
};

/**
 * The prompt lines for the current state: what it is in the middle of, what just happened, and what
 * is still open. Empty when there is nothing to say, so a fresh install carries no noise.
 */
export function buildSelfStateSection(state: SelfState, now = Date.now()): string[] {
  const lines: string[] = [];
  if (state.task) {
    const age = minutesSince(state.task.startedAt, now);
    lines.push(
      `- You are in the middle of: ${state.task.text}${age === undefined ? "" : ` (started ${age} minute${age === 1 ? "" : "s"} ago)`}`,
    );
  }
  const recent = state.actions.slice(-3);
  if (recent.length > 0) {
    const rendered = recent.map((action) => {
      const check = action.verifiedBy ? ` (${action.verifiedBy})` : "";
      return `${action.doing} -> ${OUTCOME_WORD[action.outcome]}: ${action.result}${check}`;
    });
    lines.push(`- What you just did: ${rendered.join(" | ")}`);
  }
  if (state.openLoops.length > 0) {
    const shown = state.openLoops.slice(0, 4).map((loop) => loop.text);
    lines.push(
      `- Still open, and yours to finish or hand back: ${shown.join("; ")}${state.openLoops.length > shown.length ? `; and ${state.openLoops.length - shown.length} more` : ""}`,
    );
  }
  const lastAction = state.actions.at(-1);
  if (lastAction && (!state.lastReport || Date.parse(state.lastReport.at) < Date.parse(lastAction.at))) {
    lines.push("- He has not been told about the last thing you did. Say it in short lines before you stop.");
  }
  return lines;
}
