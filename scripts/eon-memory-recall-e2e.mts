// Proof for EON's memory recall: ask questions whose answers are not in the question, and check the
// answer comes back from the corpus with its source.
//   node --experimental-strip-types --experimental-loader ./scripts/eon-ts-resolve.mjs ./scripts/eon-memory-recall-e2e.mts
//
// What this can and cannot show: it proves retrieval. It cannot prove the model writes a good answer
// from the retrieved lines, because no model runs on this machine. So every check below is about the
// material the model would be handed: the right chunk, from the right document, inside the budget.
import {
  loadMemoryCorpus,
  prepareTurnMemoryRecall,
  resetMemoryCorpusCache,
  DEFAULT_RECALL_BUDGET_BYTES,
} from "../src/agents/memory-recall.ts";
import { normalizeArabic, retrieveChunks, tokenize } from "../src/agents/memory-retrieval.ts";
import { buildMemoryFactsSection } from "../src/agents/memory-store.ts";

let pass = 0;
let fail = 0;
const check = (label: string, ok: boolean, detail?: string) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${!ok && detail ? `  <- ${detail}` : ""}`);
  ok ? pass++ : fail++;
};

resetMemoryCorpusCache();
const corpus = loadMemoryCorpus();
check(`the corpus loads (${corpus.length} chunks)`, corpus.length > 300, String(corpus.length));
const sources = new Set(corpus.map((chunk) => chunk.source));
check(`it covers the vault and the repo record (${sources.size} documents)`, sources.has("entities/people/noah.md") && sources.has("EON-LEDGER.md"));

// Each case: a question, and a string the right answer must contain. The question never contains it.
const cases: { question: string; expect: string; why: string }[] = [
  {
    question: "which repository do your own changes get pushed to?",
    expect: "Eon Agent",
    why: "the push rule names the repository",
  },
  {
    question: "what is broken about Telegram voice notes?",
    expect: "tools.media.audio",
    why: "the voice note gate is a config flag",
  },
  {
    question: "what did we decide about the systemd service unit name?",
    expect: "openclaw-gateway",
    why: "the unit stays under its old name",
  },
  {
    question: "how many working days does the one-owner rebuild cost?",
    expect: "13 to 17",
    why: "the architecture document gives a day range",
  },
  {
    question: "where does he work and when is his last day?",
    expect: "CCI",
    why: "his job and last day are in the profile",
  },
  {
    question: "what is the memory store file name?",
    expect: "facts.jsonl",
    why: "the memory store's file name is in the ledger",
  },
];

for (const testCase of cases) {
  const facts = prepareTurnMemoryRecall({ query: testCase.question });
  const joined = facts.map((fact) => `${fact.subject}: ${fact.fact}`).join("\n");
  const hit = joined.includes(testCase.expect);
  check(`"${testCase.question}" recalls the answer (${testCase.why})`, hit, `${facts.length} chunks, no "${testCase.expect}"`);
  const bytes = facts.reduce(
    (total, fact) => total + Buffer.byteLength(`${fact.subject}: ${fact.fact}\n[${fact.said}]\n`, "utf8"),
    0,
  );
  check(`  and stays inside the ${DEFAULT_RECALL_BUDGET_BYTES} byte budget (${bytes} B)`, bytes <= DEFAULT_RECALL_BUDGET_BYTES, String(bytes));
  const provenance = facts.every((fact) => fact.said.includes("·") && sources.has(fact.said.split(" · ")[0] ?? ""));
  check("  every recalled line carries a real source path", provenance, facts.map((fact) => fact.said).join(" | "));
}

// A question the corpus cannot answer returns nothing, rather than the nearest thing.
const noise = retrieveChunks("photosynthesis chlorophyll chloroplast thylakoid", corpus);
check("an unrelated question returns no chunks", noise.length === 0, `${noise.length} chunks`);
const noiseFacts = prepareTurnMemoryRecall({ query: "how do I bake sourdough bread" });
check("and the turn loader stays empty for it", noiseFacts.length === 0, `${noiseFacts.length} facts`);

// Diversity: no single document may fill the slice.
const wide = prepareTurnMemoryRecall({ query: "what is his income plan across freelancing and videos", limit: 6 });
const perSource = new Map<string, number>();
for (const fact of wide) {
  const source = fact.said.split(" · ")[0] ?? "";
  perSource.set(source, (perSource.get(source) ?? 0) + 1);
}
check(
  "no single document takes the whole slice",
  [...perSource.values()].every((count) => count <= 4),
  [...perSource.entries()].map(([source, count]) => `${source}:${count}`).join(", "),
);

// Arabic: the corpus is mostly English, so what is proven here is the folding, not a lookup.
check("hamza folds: أحمد -> احمد", normalizeArabic("أحمد") === "احمد");
check("ta marbuta folds: قهوة -> قهوه", normalizeArabic("قهوة") === "قهوه");
check("alef maqsura folds: على -> علي", normalizeArabic("على") === "علي");
check("diacritics are dropped", normalizeArabic("كِتَاب") === "كتاب");
check("an Arabic question tokenizes", tokenize("فين بيشتغل نوح").length >= 2, tokenize("فين بيشتغل نوح").join(","));

// The section the prompt receives, printed so the shape can be read, not just counted.
const demo = prepareTurnMemoryRecall({ query: "what did we decide about the systemd service unit name?" });
const section = buildMemoryFactsSection(demo);
check("the prompt section renders recorded lines with their source", section.join("\n").includes("(recorded: EON-LEDGER.md"), section.join(" ").slice(0, 160));
check("and it is the section the memory renderer already owns", section[0] === "## What You Remember", section[0]);

console.log("\n---- what the prompt receives for that question ----");
for (const fact of demo) {
  console.log(`[${fact.said}] ${fact.subject}: ${fact.fact.slice(0, 240).replace(/\n/gu, " ")}...`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
