// End-to-end proof for EON's memory loop: one sentence in, the fact back on a later turn.
// Run it on a machine with no build step and no installed dependencies:
//   node --experimental-strip-types --experimental-loader ./scripts/eon-ts-resolve.mjs ./scripts/eon-memory-e2e.mts write
//   node --experimental-strip-types --experimental-loader ./scripts/eon-ts-resolve.mjs ./scripts/eon-memory-e2e.mts read
//   node --experimental-strip-types --experimental-loader ./scripts/eon-ts-resolve.mjs ./scripts/eon-memory-e2e.mts parse
//   node --experimental-strip-types --experimental-loader ./scripts/eon-ts-resolve.mjs ./scripts/eon-memory-e2e.mts empty
// The write and read phases are separate processes on purpose: that is the durability claim.
import fs from "node:fs";
import path from "node:path";

// Paths are resolved from this file so the proof runs from any checkout.
const agentModule = (name: string) => new URL(`../src/agents/${name}`, import.meta.url).href;
const { memoryStoreFor, readMemoryFacts, buildMemoryFactsSection } = await import(
  agentModule("memory-store.ts")
);
const { executeMemorySave, parseMemorySaveInput } = await import(agentModule("memory-save.ts"));
const { prepareTurnMemoryFacts } = await import(agentModule("memory-facts-prepare.ts"));
const { buildMemoryWritebackSection } = await import(agentModule("memory-writeback-prompt.ts"));

const stateDir = "/tmp/eon-memory-e2e";
const agentId = "main";
const store = memoryStoreFor(stateDir);
let pass = 0;
let fail = 0;
const check = (label: string, ok: boolean) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  ok ? pass++ : fail++;
};

if (process.argv[2] === "write") {
  fs.rmSync(stateDir, { recursive: true, force: true });
  // Turn 1: he says one sentence. The model calls memory_save with the words quoted.
  const said = "أنا مش بحب القهوة بالسكر، بحبها سادة";
  const outcome = executeMemorySave(store, {
    subject: "القهوة",
    fact: "بيشربها سادة من غير سكر",
    source: "user_told",
    said,
  });
  console.log(`saved id=${outcome.fact.id} action=${outcome.action}`);
  check("turn 1 wrote one fact", readMemoryFacts(store).length === 1);

  // A fact with no source words is refused, and the refusal writes nothing.
  let refused = "";
  try {
    executeMemorySave(store, { subject: "x", fact: "y", source: "user_told", said: "   " });
  } catch (error) {
    refused = error instanceof Error ? error.message : String(error);
  }
  check(`provenance refused (${refused || "no error"})`, refused.includes("said is required"));
  check("refusal wrote nothing", readMemoryFacts(store).length === 1);

  // An unknown source is refused rather than defaulted to the user's voice.
  let badSource = "";
  try {
    executeMemorySave(store, { subject: "x", fact: "y", source: "guess", said: "z" });
  } catch (error) {
    badSource = error instanceof Error ? error.message : String(error);
  }
  check(`unknown source refused (${badSource || "no error"})`, badSource.includes("user_told"));
} else if (process.argv[2] === "read") {
  // A separate process: nothing in memory, only the log on disk.
  const turnText = "هاتلي قهوة الصبح";
  const facts = prepareTurnMemoryFacts({ stateDir, agentId, turnText, enabled: true });
  const section = buildMemoryFactsSection(facts);
  check("fresh process loads the fact", facts.length === 1);
  check("it carries what he actually said", facts[0]?.said.includes("سادة"));
  check("the turn gets it without being told again", section.join("\n").includes("بيشربها سادة"));
  console.log("---- what the prompt shows on turn 2 ----");
  console.log(section.join("\n"));

  // An unrelated sentence still gets it: recency is the fallback when nothing matches.
  const unrelated = prepareTurnMemoryFacts({ stateDir, agentId, turnText: "فكرني أشتري حليب", enabled: true });
  check("unrelated turn still recalls it", buildMemoryFactsSection(unrelated).join("\n").includes("القهوة"));

  // He changes his mind: supersede by the id the prompt showed him.
  const id = facts[0].id;
  const replaced = executeMemorySave(store, {
    subject: "القهوة",
    fact: "بقى بيشربها بالحليب",
    source: "user_told",
    said: "خلاص بقيت بحبها بحليب",
    supersede: id,
  });
  check(`supersede reported (${replaced.action})`, replaced.action === "superseded" && replaced.replaced === id);
  const after = prepareTurnMemoryFacts({ stateDir, agentId, turnText: "قهوة", enabled: true });
  const rendered = buildMemoryFactsSection(after).join("\n");
  check("the new fact is what he gets now", rendered.includes("بالحليب"));
  check("the replaced fact is gone from the prompt", !rendered.includes("سادة من غير سكر"));
  const raw = fs.readFileSync(path.join(stateDir, "memory", "facts.jsonl"), "utf-8");
  check("the old record is still on disk", raw.includes(id) && raw.includes("سادة من غير سكر"));
  check("log is append-only, 3 lines (fact, fact, supersede)", raw.trim().split("\n").length === 3);

  // A bad supersede id fails without writing a duplicate.
  let badId = "";
  try {
    executeMemorySave(store, { subject: "x", fact: "y", source: "user_told", said: "z", supersede: "f-nope" });
  } catch (error) {
    badId = error instanceof Error ? error.message : String(error);
  }
  check(`bad supersede id refused (${badId || "no error"})`, badId.includes("nothing was written"));
  check("bad supersede wrote nothing", readMemoryFacts(store).length === 1);

  // The write-back instruction follows the tool that is actually present.
  const withSave = buildMemoryWritebackSection({ toolNames: ["memory_save", "read"] });
  const withPlugin = buildMemoryWritebackSection({ toolNames: ["knowledge_save_page", "knowledge_create_claim"] });
  const withNeither = buildMemoryWritebackSection({ toolNames: ["read"] });
  check("write-back names memory_save when it is present", withSave.join("\n").includes("memory_save"));
  check("plugin branch still works", withPlugin.join("\n").includes("knowledge_save_page"));
  check("no tools, no promise", withNeither.length === 0);
} else if (process.argv[2] === "parse") {
  // The tool call's arguments, exactly as a model sends them.
  const parsed = parseMemorySaveInput({
    subject: " القهوة ",
    fact: "بيشربها سادة",
    said: "أنا بشربها سادة",
  });
  check("parses a normal call", parsed.subject === "القهوة" && parsed.fact === "بيشربها سادة");
  check("source defaults to user_told", parsed.source === "user_told");
  const errs: string[] = [];
  for (const missing of ["subject", "fact", "said"] as const) {
    const call: Record<string, unknown> = { subject: "a", fact: "b", said: "c" };
    delete call[missing];
    try {
      parseMemorySaveInput(call);
      errs.push(`${missing}: no error`);
    } catch (error) {
      errs.push(error instanceof Error ? error.message : String(error));
    }
  }
  check(`each missing field names itself (${errs.join(" | ")})`,
    errs.every((message, index) => message.startsWith(["subject", "fact", "said"][index])));
  let nonString = "";
  try {
    parseMemorySaveInput({ subject: 5, fact: "b", said: "c" });
  } catch (error) {
    nonString = error instanceof Error ? error.message : String(error);
  }
  check(`non-string subject refused (${nonString})`, nonString.startsWith("subject is required"));
} else if (process.argv[2] === "empty") {
  const fresh = fs.mkdtempSync("/tmp/eon-empty-");
  check("empty store, nothing rendered", buildMemoryFactsSection(prepareTurnMemoryFacts({ stateDir: fresh, agentId, turnText: "قهوة", enabled: true })).length === 0);
  check("disabled means nothing loaded", prepareTurnMemoryFacts({ stateDir, agentId, turnText: "قهوة", enabled: false }).length === 0);
  check("missing agent id is safe", prepareTurnMemoryFacts({ stateDir, agentId: "", turnText: "قهوة" }).length === 0);
  // A fact written by the build that partitioned memory per agent still comes back.
  const legacyDir = path.join(fresh, "agents", agentId, "memory");
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.writeFileSync(
    path.join(legacyDir, "facts.jsonl"),
    `${JSON.stringify({ kind: "fact", id: "f-legacy-0001", subject: "القهوة", fact: "بيشربها سادة", source: "user_told", said: "بحبها سادة", at: "2026-12-07T00:00:00.000Z" })}\n`,
  );
  const fromLegacy = buildMemoryFactsSection(
    prepareTurnMemoryFacts({ stateDir: fresh, agentId, turnText: "قهوة", enabled: true }),
  ).join("\n");
  check("a fact under the old per-agent path still loads", fromLegacy.includes("بيشربها سادة"));
  check("and the new store is where it would be written", fs.existsSync(path.join(fresh, "memory")) === false);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
