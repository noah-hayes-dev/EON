/**
 * The honesty gate on what EON tells him.
 *
 * Why this is code and not an instruction: "never claim done without checking" is already a line in
 * the operating rules, and a line in a prompt is a suggestion the model can talk itself past. What
 * follows cannot be talked past, because the report is composed by a function that refuses.
 *
 * The three refusals, and the failure each one exists for:
 * - `done` with no stated check. That is the report that makes him distrust everything else: a
 *   change described as working when nothing established it.
 * - `blocked` with no blocker named. "Blocked" without a reason is a stop with no next step.
 * - A report with nothing in it. An empty status line reads as activity and says nothing.
 *
 * What is allowed is stated in the output rather than hidden: an unverified part of a done job is
 * reported as unverified, in the same message, not dropped.
 */
import {
  recordReport,
  type SelfStateStore,
} from "./self-state.js";

export type ReportOutcome = "done" | "failed" | "blocked" | "progress";

export type ReportInput = {
  /** What happened, in one line, in his terms. */
  what: string;
  outcome: ReportOutcome;
  /** The check that established it: a command, a URL, a file, a count. */
  verifiedBy?: string;
  /** Parts that were not checked. Stated in the message when present. */
  unverified?: readonly string[];
  /** What stops it, for a blocked report. */
  blocker?: string;
  /** The next step, when there is one. */
  next?: string;
};

export type ReportResult =
  | { ok: true; lines: string[] }
  | { ok: false; reason: string; lines: string[] };

const MAX_LINE = 240;

function clip(text: string): string {
  const single = text.trim().replace(/\s+/gu, " ");
  return single.length > MAX_LINE ? `${single.slice(0, MAX_LINE - 1)}…` : single;
}

/**
 * Compose the message he receives. Refuses rather than composes a claim the evidence does not
 * support; the caller is expected to fix the input, not to work around the refusal.
 */
export function composeReport(input: ReportInput): ReportResult {
  const what = input.what?.trim();
  const verifiedBy = input.verifiedBy?.trim();
  const blocker = input.blocker?.trim();
  const unverified = (input.unverified ?? []).map((item) => item.trim()).filter(Boolean);
  const next = input.next?.trim();

  if (!what) {
    return {
      ok: false,
      reason: "a report needs to say what happened; an empty status line reads as activity and says nothing",
      lines: [],
    };
  }
  if (input.outcome === "done" && !verifiedBy) {
    return {
      ok: false,
      reason:
        "a done report needs the check that established it: the command you ran, the URL you read, the file or the count. Say what it was, or report the job as unverified",
      lines: [],
    };
  }
  if (input.outcome === "blocked" && !blocker) {
    return {
      ok: false,
      reason: "a blocked report needs the blocker named, otherwise it is a stop with no next step",
      lines: [],
    };
  }

  const lines: string[] = [];
  if (input.outcome === "blocked" && blocker) {
    lines.push(clip(`Blocked: ${blocker}`));
    lines.push(clip(what));
  } else {
    lines.push(clip(what));
  }
  if (input.outcome === "done" && verifiedBy) {
    lines.push(clip(`Checked: ${verifiedBy}`));
  }
  if (unverified.length > 0) {
    lines.push(clip(`Unverified: ${unverified.join("; ")}`));
  }
  if (next) {
    lines.push(clip(`Next: ${next}`));
  }
  return { ok: true, lines: lines.slice(0, 5) };
}

/**
 * Compose and, when it passes the gate, record it in the self-state journal so the next turn knows
 * he was told. A refused report is not recorded: there is nothing to remember telling him.
 */
export function composeAndRecordReport(
  store: SelfStateStore,
  input: ReportInput,
  options: { delivered?: boolean; at?: string } = {},
): ReportResult {
  const result = composeReport(input);
  if (result.ok) {
    recordReport(store, result.lines, options.delivered ?? false, options.at);
  }
  return result;
}
