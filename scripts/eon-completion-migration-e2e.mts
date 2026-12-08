import fs from "node:fs";
import path from "node:path";
const here = new URL("file:///home/sandbox/openclaw-src/src/cli/");
const {
  COMPLETION_MARKER,
  COMPLETION_MARKERS,
  isCompletionMarkerLine,
  isOwnedCompletionSourceLine,
  legacyCompletionCachePaths,
} = await import(new URL("completion-markers.ts", here).href);
const { CLI_NAME } = await import(new URL("cli-name.ts", here).href);

let pass = 0;
let fail = 0;
const check = (label: string, ok: boolean) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  ok ? pass++ : fail++;
};

check(`the binary name is eon (${CLI_NAME})`, CLI_NAME === "eon");
check("the marker written now is # EON Completion", COMPLETION_MARKER === "# EON Completion");
check(
  `every marker is recognized (${COMPLETION_MARKERS.join(" / ")})`,
  COMPLETION_MARKERS.every((marker) => isCompletionMarkerLine(`  ${marker}  `)),
);
check("a user comment is not ours", !isCompletionMarkerLine("# my own comment"));

const currentCache = "/home/noah/.eon/completions/eon.bash";
const legacyCache = "/home/noah/.eon/completions/openclaw.bash";
check(
  `the old cache path is derived (${legacyCompletionCachePaths(currentCache).join(", ")})`,
  legacyCompletionCachePaths(currentCache).length === 1 &&
    legacyCompletionCachePaths(currentCache)[0] === legacyCache,
);
check(
  "the old guarded source line is recognized as ours",
  isOwnedCompletionSourceLine(`[ -f "${legacyCache}" ] && source "${legacyCache}"`, currentCache),
);
check(
  "the old unescaped source line is recognized as ours",
  isOwnedCompletionSourceLine(`source "${legacyCache}"`, currentCache),
);
check(
  "a source line for someone else's cache is not ours",
  !isOwnedCompletionSourceLine(`[ -f "/tmp/other/completions/eon.bash" ] && source "/tmp/other/completions/eon.bash"`, currentCache),
);

// The install loop's line handling, copied from installCompletion because that module cannot load
// here without the workspace packages. The predicates and the block text are the shipped ones.
function planPass(content: string, cachePath: string, sourceLine: string) {
  const lines = content.split("\n");
  const filtered: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (isCompletionMarkerLine(line)) {
      const following = lines[i + 1] ?? "";
      if (isOwnedCompletionSourceLine(following, cachePath)) {
        i += 1;
      }
      continue;
    }
    if (isOwnedCompletionSourceLine(line, cachePath)) {
      continue;
    }
    filtered.push(line);
  }
  const trimmed = filtered.join("\n").replace(/(?<!\n)\n+$/u, "");
  const block = `${COMPLETION_MARKER}\n${sourceLine}`;
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

const legacyProfile = `export IMPORTANT=keep\n\n# OpenClaw Completion\n[ -f "${legacyCache}" ] && source "${legacyCache}"\n`;
const newSource = `[ -f "${currentCache}" ] && source "${currentCache}"`;
const pass1 = planPass(legacyProfile, currentCache, newSource);
console.log("\n---- after the first install ----");
console.log(pass1);
check("the user's own line survives", pass1.includes("export IMPORTANT=keep"));
check("the old block is gone", !pass1.includes("openclaw.bash") && !pass1.includes("# EON Completion"));
check("exactly one marker remains", pass1.match(/^# (?:EON|OpenClaw) Completion$/gm)?.length === 1);
check("the new block points at the new cache", pass1.includes(currentCache));

const pass2 = planPass(pass1, currentCache, newSource);
check("the second install is byte-identical (idempotent)", pass2 === pass1);

const pass3 = planPass(pass2, currentCache, newSource);
check("and so is the third", pass3 === pass1);

// The census must still recognize a gateway started before the rename.
const censusSource = fs.readFileSync("/home/sandbox/openclaw-src/src/infra/eon-process-census.ts", "utf8");
const censusRegex = /\/\^\(\?:eon\|openclaw\)-\(\?:gateway\|node-worker\)\$\/u/;
check("the census regex is in the file", censusRegex.test(censusSource));
const accepts = /^(?:eon|openclaw)-(?:gateway|node-worker)$/u;
check(
  "the census accepts both gateway titles",
  accepts.test("eon-gateway") && accepts.test("openclaw-gateway") && !accepts.test("gateway"),
);

// The run loop promotes whichever base title the process carries.
const runLoop = fs.readFileSync("/home/sandbox/openclaw-src/src/cli/gateway-cli/run-loop.ts", "utf8");
check("the run loop promotes both base titles", runLoop.includes("[CLI_NAME, ...LEGACY_CLI_NAMES].find("));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
