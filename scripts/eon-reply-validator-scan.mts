/**
 * Run the substantive-reply validator over real replies.
 *
 * Input: a JSONL file whose lines are {"id": string, "text": string, "at"?: string}. Output: one
 * line per reply, the warning text for each flagged reply, and the counter at the end. Exit code is
 * 0 whatever it finds: this reports, it does not fail a build.
 *
 *   node --experimental-strip-types ./scripts/eon-reply-validator-scan.mts <replies.jsonl> [--record <events.jsonl>]
 */
import fs from "node:fs";
import {
  recordValidationEvent,
  summarizeValidationEvents,
  validateSubstantiveReply,
} from "../src/agents/substantive-reply-validator.ts";

const [inputPath, ...rest] = process.argv.slice(2);
if (!inputPath) {
  console.error("usage: eon-reply-validator-scan.mts <replies.jsonl> [--record <events.jsonl>]");
  process.exit(2);
}
const recordIndex = rest.indexOf("--record");
const recordPath = recordIndex >= 0 ? rest[recordIndex + 1] : undefined;

const lines = fs
  .readFileSync(inputPath, "utf8")
  .split("\n")
  .filter((line) => line.trim().length > 0);

let substantive = 0;
let flagged = 0;
const perRule = { rule2: 0, rule3: 0 };
for (const line of lines) {
  const entry = JSON.parse(line) as { id?: string; text?: string; at?: string };
  const text = entry.text ?? "";
  const result = validateSubstantiveReply({ text });
  if (result.substantive) {
    substantive += 1;
  }
  const id = entry.id ?? "(no id)";
  const verdict = !result.substantive
    ? "not-substantive"
    : result.fired.length === 0
      ? "clean"
      : `FLAGGED ${result.fired.join(",")}`;
  if (result.fired.length > 0) {
    flagged += 1;
    if (result.fired.includes("rule2_assumption_and_falsifier")) {
      perRule.rule2 += 1;
    }
    if (result.fired.includes("rule3_unasked_report")) {
      perRule.rule3 += 1;
    }
  }
  console.log(`${id}  ${text.length}B  ${verdict}`);
  for (const warning of result.warnings) {
    console.log(`    would warn: ${warning}`);
  }
  if (recordPath) {
    recordValidationEvent(recordPath, {
      at: entry.at ?? new Date().toISOString(),
      substantive: result.substantive,
      fired: result.fired,
      replyChars: text.length,
    });
  }
}

console.log(
  `\nreplies ${lines.length} | substantive ${substantive} | flagged ${flagged} (rule2 ${perRule.rule2}, rule3 ${perRule.rule3})`,
);
if (recordPath) {
  console.log(`counter: ${JSON.stringify(summarizeValidationEvents(recordPath))}`);
}
