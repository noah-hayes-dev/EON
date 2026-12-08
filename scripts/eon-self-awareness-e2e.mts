// Proof for EON's self-awareness: a record of what it is doing, the honesty gate on what it says,
// and the read-back that puts both in front of the next turn.
//   node --experimental-strip-types --experimental-loader ./scripts/eon-ts-resolve.mjs ./scripts/eon-self-awareness-e2e.mts write
//   ... read
//   ... close
// The write and read phases are separate processes on purpose: the claim is that the next turn
// knows what the last one was doing, and only a new process can show that.
import fs from "node:fs";
import {
  beginTask,
  buildSelfStateSection,
  closeLoop,
  endTask,
  openLoop,
  readSelfState,
  recordAction,
  selfStateStore,
} from "../src/agents/self-state.ts";
import { composeReport } from "../src/agents/self-report.ts";

let pass = 0;
let fail = 0;
const check = (label: string, ok: boolean, detail?: string) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${!ok && detail ? `  <- ${detail}` : ""}`);
  ok ? pass++ : fail++;
};

const stateDir = "/tmp/eon-self-awareness-e2e";
const store = selfStateStore(stateDir);
const phase = process.argv[2] ?? "all";

// ---- the honesty gate, no files involved ----
if (phase === "all") {
  const refusedDone = composeReport({ what: "The build is fixed", outcome: "done" });
  check("a done report with no check is refused", !refusedDone.ok, JSON.stringify(refusedDone));
  check(
    "and the refusal says what is missing",
    !refusedDone.ok && refusedDone.reason.includes("the check that established it"),
    !refusedDone.ok ? refusedDone.reason : "",
  );
  const refusedBlocked = composeReport({ what: "Waiting on the laptop", outcome: "blocked" });
  check("a blocked report with no blocker is refused", !refusedBlocked.ok);
  const refusedEmpty = composeReport({ what: "   ", outcome: "progress" });
  check("an empty report is refused", !refusedEmpty.ok);
  const accepted = composeReport({
    what: "EON's memory layer is in the branch",
    outcome: "done",
    verifiedBy: "scripts/eon-memory-recall-e2e.mts, 30 checks passed",
    unverified: ["no compile on this machine"],
    next: "apply patches 29 to 39 on the laptop",
  });
  check("a verified done report passes", accepted.ok, JSON.stringify(accepted));
  check(
    "it names the check and keeps the unverified part",
    accepted.ok &&
      accepted.lines.some((line) => line.startsWith("Checked: ")) &&
      accepted.lines.some((line) => line.startsWith("Unverified: ")),
    accepted.ok ? accepted.lines.join(" | ") : "",
  );
  check("it stays to five short lines", accepted.ok && accepted.lines.length <= 5);
}

// ---- the record, written by one process ----
if (phase === "write" || phase === "all") {
  fs.rmSync(stateDir, { recursive: true, force: true });
  const taskId = beginTask(store, "Get the self-awareness slice into eon-core");
  check("a task starts", readSelfState(store).task?.id === taskId);

  const verified = recordAction(store, {
    doing: "ran the recall proof",
    expected: "30 checks pass",
    result: "30 passed, 0 failed",
    outcome: "worked",
    verifiedBy: "node scripts/eon-memory-recall-e2e.mts",
  });
  check("a checked success is recorded as worked", verified.outcome === "worked");

  const unverified = recordAction(store, {
    doing: "changed the prompt wiring",
    expected: "the section renders",
    result: "edited four files",
    outcome: "worked",
  });
  check(
    "an unchecked success is downgraded to unverified, not accepted",
    unverified.outcome === "unknown" && (unverified.verifiedBy ?? "").includes("no check was recorded"),
    JSON.stringify(unverified),
  );

  const failure = recordAction(store, {
    doing: "ran the owner proof",
    expected: "25 checks pass",
    result: "1 failed on a missing owner block",
    outcome: "failed",
    verifiedBy: "node scripts/eon-owner-e2e.mts",
  });
  check("a failure is recorded with what established it", failure.outcome === "failed");

  const loopA = openLoop(store, "apply patches 29 to 39 on the laptop");
  openLoop(store, "decide whether the corpus lives in the repo");
  closeLoop(store, loopA);
  const afterLoops = readSelfState(store);
  check("one loop is closed and one stays open", afterLoops.openLoops.length === 1, String(afterLoops.openLoops.length));
  console.log("write phase done");
}

// ---- what the next turn sees, from a new process ----
if (phase === "read" || phase === "all") {
  const state = readSelfState(store);
  const section = buildSelfStateSection(state);
  const text = section.join("\n");
  check("the task is still in progress for the next turn", text.includes("in the middle of"), text);
  check("the last actions are there with their outcomes", text.includes("ran the owner proof -> failed"), text);
  check("the downgraded action reads as unverified", text.includes("-> unverified"), text);
  check("the open loop is named", text.includes("decide whether the corpus lives in the repo"), text);
  check("and the closed one is not", !text.includes("apply patches 29 to 39"), text);
  check("it knows he has not been told", text.includes("has not been told"), text);
  const bytes = Buffer.byteLength(text, "utf8");
  check(`the section fits its manifest budget of 1,000 bytes (${bytes} B)`, bytes <= 1_000, String(bytes));
  console.log("\n---- what the next turn receives ----");
  console.log(text);
}

// ---- after the work is closed ----
if (phase === "close" || phase === "all") {
  endTask(store);
  const state = readSelfState(store);
  const text = buildSelfStateSection(state).join("\n");
  check("a closed task is no longer in the middle of anything", !text.includes("in the middle of"), text);
  check("the history survives the close", text.includes("ran the owner proof -> failed"), text);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
