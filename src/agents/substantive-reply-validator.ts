/**
 * Checks the visible half of two operating rules on a substantive turn.
 *
 * Rule 2 says anything that matters is answered in two passes and the pass the user reads names the
 * assumption behind it and what would change the agent's mind. Rule 3 says substantive work ends
 * with a report the user did not ask for: what was noticed, what is at risk, what comes next, ranked.
 *
 * The first pass of rule 2 is internal, so no code can see it. This checks the second pass only:
 * whether the reply states an assumption and a falsifier, and whether it carries the unasked report.
 * It warns. It never blocks, because a lint that withholds a reply is a worse failure than the miss
 * it catches, and it records every fire so "is the rule holding" is a count rather than an opinion.
 */
import fs from "node:fs";
import path from "node:path";

export type ReplyCheckId = "rule2_assumption_and_falsifier" | "rule3_unasked_report";

export type ReplyTurnInput = {
  text: string;
  /** The turn changed a file, a commit, a config or an external record. */
  changedSomething?: boolean;
  /** The turn states something about the world the agent had to look up. */
  claimedExternalState?: boolean;
  /** The turn tells the user what to do. */
  recommended?: boolean;
};

export type ReplyValidationResult = {
  substantive: boolean;
  fired: ReplyCheckId[];
  warnings: string[];
};

export type ReplyValidationEvent = {
  at: string;
  substantive: boolean;
  fired: ReplyCheckId[];
  replyChars: number;
};

const ACK = /^(?:ok|okay|done|got it|sure|yep|yes|no|noted|thanks|thank you|will do|on it)\b/i;
const ASSUMPTION =
  /\b(?:assum(?:e|es|ed|ing|ption|ptions)|taking it that|on the basis that|presuppos\w+|i am going on)\b/i;
const FALSIFIER =
  /\b(?:would change my mind|would prove me wrong|would falsify|i would drop this if|if (?:that|this|it) (?:is|turns out to be) (?:wrong|false)|unless [^.\n]{3,80}(?:is|are) (?:wrong|false))\b/i;
const NOTICED = /\b(?:i noticed|what i noticed|noticed:|worth noticing)\b/i;
const RISK = /\b(?:at risk|risks?\b|risky\b|cost of being wrong)\b/i;
const NEXT = /\b(?:what i would do next|next step|next:|i would (?:next|then) (?:do|check|fix))\b/i;
const LIST_MARK = /(?:^|\n)\s*(?:[-*\u2022]|\d+[.)])\s+\S/g;
const ORDINAL = /\b(?:first|second|third)\b/i;

/**
 * A turn is substantive when it did something, asserted something about the world, or recommended
 * something. Without those flags it is substantive when it is more than a short line: an
 * acknowledgement ("done", "ok") is not the kind of turn either rule is about, and treating it as one
 * is how a check like this earns its way into being ignored. The length test is a stand-in for
 * "carries an argument", not a quality judgement.
 */
export function isSubstantiveTurn(input: ReplyTurnInput): boolean {
  const text = input.text.trim();
  if (!text) {
    return false;
  }
  if (input.changedSomething || input.claimedExternalState || input.recommended) {
    return true;
  }
  if (ACK.test(text) && text.length <= 40) {
    return false;
  }
  const lines = text.split("\n").filter((line) => line.trim().length > 0);
  if (lines.length === 1) {
    return text.length > 160;
  }
  return lines.some((line) => line.trim().length > 40) || text.length > 160;
}

/** Rule 2, visible half: an assumption stated as such, and what would change the agent's mind. */
export function statesAssumptionAndFalsifier(text: string): boolean {
  return ASSUMPTION.test(text) && FALSIFIER.test(text);
}

/** Rule 3: noticed, at risk, next, and the next part ranked rather than a bare list of ideas. */
export function statesUnaskedReport(text: string): boolean {
  if (!(NOTICED.test(text) && RISK.test(text) && NEXT.test(text))) {
    return false;
  }
  const marks = text.match(LIST_MARK) ?? [];
  return marks.length >= 2 || ORDINAL.test(text);
}

export function validateSubstantiveReply(input: ReplyTurnInput): ReplyValidationResult {
  const substantive = isSubstantiveTurn(input);
  if (!substantive) {
    return { substantive: false, fired: [], warnings: [] };
  }
  const text = input.text;
  const fired: ReplyCheckId[] = [];
  const warnings: string[] = [];
  if (!statesAssumptionAndFalsifier(text)) {
    fired.push("rule2_assumption_and_falsifier");
    warnings.push(
      "Rule 2: this reply does not say what it is relying on and what would change its mind. " +
        "Name the assumption, and name the thing that would prove it wrong.",
    );
  }
  if (!statesUnaskedReport(text)) {
    fired.push("rule3_unasked_report");
    warnings.push(
      "Rule 3: this reply has no report the user did not ask for. Add what you noticed, what is at " +
        "risk, and what you would do next, best first.",
    );
  }
  return { substantive: true, fired, warnings };
}

/**
 * Validate one reply at the point it becomes the turn's answer, and record the event.
 *
 * The caller keeps the result: this never edits the reply. A warning that rewrote the user's message
 * would be a worse failure than the miss it reports, and the count is what makes the rule visible.
 */
export function checkReplyForTurn(params: {
  text: string;
  stateDir: string;
  changedSomething?: boolean;
  claimedExternalState?: boolean;
  recommended?: boolean;
  at?: Date;
}): { result: ReplyValidationResult; eventPath: string } {
  const result = validateSubstantiveReply({
    text: params.text,
    changedSomething: params.changedSomething,
    claimedExternalState: params.claimedExternalState,
    recommended: params.recommended,
  });
  const eventPath = path.join(params.stateDir, "reply-checks.jsonl");
  recordValidationEvent(eventPath, {
    at: (params.at ?? new Date()).toISOString(),
    substantive: result.substantive,
    fired: result.fired,
    replyChars: params.text.length,
  });
  return { result, eventPath };
}

/** Append one line per checked turn, so the fire rate can be read back as a number. */
export function recordValidationEvent(filePath: string, event: ReplyValidationEvent): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  fs.appendFileSync(filePath, `${JSON.stringify(event)}\n`);
}

/** Read back the counter: how many turns were checked, how many fired, and which rule fired. */
export function summarizeValidationEvents(filePath: string): {
  turns: number;
  substantive: number;
  fired: number;
  rule2: number;
  rule3: number;
} {
  const summary = { turns: 0, substantive: 0, fired: 0, rule2: 0, rule3: 0 };
  let raw = "";
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    return summary;
  }
  for (const line of raw.split("\n")) {
    if (!line.trim()) {
      continue;
    }
    summary.turns += 1;
    try {
      const event = JSON.parse(line) as ReplyValidationEvent;
      if (event.substantive) {
        summary.substantive += 1;
      }
      if (event.fired?.includes("rule2_assumption_and_falsifier")) {
        summary.rule2 += 1;
      }
      if (event.fired?.includes("rule3_unasked_report")) {
        summary.rule3 += 1;
      }
      if ((event.fired ?? []).length > 0) {
        summary.fired += 1;
      }
    } catch {
      // A malformed line is not a reason to lose the count of the good ones.
    }
  }
  return summary;
}
