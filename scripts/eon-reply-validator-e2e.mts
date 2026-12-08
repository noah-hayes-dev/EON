/**
 * Runnable proof for the substantive-reply validator. Runs the module, does not read it.
 *
 *   node --experimental-strip-types ./scripts/eon-reply-validator-e2e.mts
 */
import {
  isSubstantiveTurn,
  statesAssumptionAndFalsifier,
  statesUnaskedReport,
  summarizeValidationEvents,
  validateSubstantiveReply,
  recordValidationEvent,
} from "../src/agents/substantive-reply-validator.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let failures = 0;
let checks = 0;
function check(name: string, condition: boolean): void {
  checks += 1;
  if (!condition) {
    failures += 1;
    console.log(`FAIL ${name}`);
  }
}

// The two halves are independent: a reply can satisfy one rule and not the other.
const full = [
  "Pushed it to eon-core as a730c66bf.",
  "I am assuming his laptop clone shares the base commit be9fd8d3c, because a patch that applies onto a different base would need --3way. That assumption would change my mind if git am reports a conflict on the first patch.",
  "What I noticed: the archive is one commit behind HEAD now.",
  "At risk: the Android namespace is still the old one and cannot be built here.",
  "What I would do next:",
  "1. Rebuild the archive to the new HEAD.",
  "2. Build the Android app on his machine.",
].join("\n");

const noAssumption = [
  "Pushed it to eon-core as a730c66bf.",
  "What I noticed: the archive is one commit behind HEAD.",
  "At risk: the Android namespace is still the old one.",
  "What I would do next:",
  "1. Rebuild the archive.",
  "2. Build the Android app.",
].join("\n");

const noReport = [
  "Pushed it to eon-core as a730c66bf.",
  "I am assuming his clone shares the base commit be9fd8d3c. That would change my mind if git am conflicts on the first patch.",
].join("\n");

check("full reply satisfies rule 2", statesAssumptionAndFalsifier(full));
check("full reply satisfies rule 3", statesUnaskedReport(full));
check("full reply is substantive", isSubstantiveTurn({ text: full }));
check("full reply fires nothing", validateSubstantiveReply({ text: full }).fired.length === 0);

check("no-assumption reply fails rule 2", !statesAssumptionAndFalsifier(noAssumption));
check("no-assumption reply passes rule 3", statesUnaskedReport(noAssumption));
const r1 = validateSubstantiveReply({ text: noAssumption });
check("no-assumption reply fires only rule 2", r1.fired.length === 1 && r1.fired[0] === "rule2_assumption_and_falsifier");
check("no-assumption warning names the rule", r1.warnings[0]?.startsWith("Rule 2:") === true);

const r2 = validateSubstantiveReply({ text: noReport });
check("no-report reply fires only rule 3", r2.fired.length === 1 && r2.fired[0] === "rule3_unasked_report");
check("no-report warning names the rule", r2.warnings[0]?.startsWith("Rule 3:") === true);

// An acknowledgement is not a turn either rule is about, and must not be nagged.
check("ack is not substantive", !isSubstantiveTurn({ text: "done" }));
check("ack fires nothing", validateSubstantiveReply({ text: "done" }).fired.length === 0);
check("short one-liner is not substantive", !isSubstantiveTurn({ text: "Sent the message to Sam." }));
check("a flagged change is substantive whatever its length", isSubstantiveTurn({ text: "Fixed.", changedSomething: true }));
check("an unranked report fails rule 3", !statesUnaskedReport("I noticed a risk. Next step is to check it."));

// The counter has to survive a read-back, including a malformed line.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eon-validator-"));
const file = path.join(dir, "events.jsonl");
recordValidationEvent(file, { at: new Date(0).toISOString(), substantive: true, fired: ["rule2_assumption_and_falsifier"], replyChars: 400 });
recordValidationEvent(file, { at: new Date(0).toISOString(), substantive: true, fired: [], replyChars: 400 });
recordValidationEvent(file, { at: new Date(0).toISOString(), substantive: false, fired: [], replyChars: 5 });
fs.appendFileSync(file, "{not json}\n");
const summary = summarizeValidationEvents(file);
check("counter counts every line", summary.turns === 4);
check("counter counts substantive turns", summary.substantive === 2);
check("counter counts fires", summary.fired === 1 && summary.rule2 === 1 && summary.rule3 === 0);
fs.rmSync(dir, { recursive: true, force: true });

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures === 0 ? 0 : 1);
