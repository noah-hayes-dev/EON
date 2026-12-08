// Proof for the one-owner config check: what a config that describes him looks like, and what every
// shape that still describes a fleet says out loud.
// Run it on a machine with no build step and no installed dependencies:
//   node --experimental-strip-types --experimental-loader ./scripts/eon-ts-resolve.mjs ./scripts/eon-owner-e2e.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const moduleHref = new URL("../src/config/eon-owner.ts", import.meta.url).href;
const { inspectEonOwner, inspectEonOwnerFile, formatEonOwnerFindings, formatFleetFindings } = await import(
  moduleHref
);

let pass = 0;
let fail = 0;
const check = (label: string, ok: boolean, detail?: string) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${!ok && detail ? `  <- ${detail}` : ""}`);
  ok ? pass++ : fail++;
};
const codes = (inspection: { findings: { code: string }[] }) =>
  inspection.findings.map((finding) => finding.code);

// 1. The config that describes him: one owner block, nothing else.
const hisConfig = {
  owner: {
    name: "Noah Hayes",
    phone: "+201270183412",
    email: "noah@example.com",
    timezone: "Africa/Cairo",
    repository: "noah-hayes-dev/eon-agent",
  },
  channels: { telegram: { accounts: { primary: { token: "redacted" } } } },
};
const his = inspectEonOwner(hisConfig);
check("his config resolves one owner", his.owner?.name === "Noah Hayes", JSON.stringify(his.owner));
check("his config has no findings", his.findings.length === 0, codes(his).join(","));
check("handles survive", his.owner?.phone === "+201270183412" && his.owner?.timezone === "Africa/Cairo");
check("one account in a channel is not a finding", !codes(his).includes("second-account"));

// 2. No owner block at all.
const bare = inspectEonOwner({});
check("empty config reports no-owner", codes(bare).join(",") === "no-owner", codes(bare).join(","));
check("and no owner is returned", bare.owner === undefined);

// 3. Owner block of the wrong shape.
check(
  'owner as a string is refused with a plain message',
  codes(inspectEonOwner({ owner: "Noah" })).join(",") === "owner-not-an-object",
  codes(inspectEonOwner({ owner: "Noah" })).join(","),
);
check(
  "a blank owner name is a finding, not an owner",
  codes(inspectEonOwner({ owner: { name: "   " } })).join(",") === "owner-name-missing",
);
check("not-a-config at all is handled", codes(inspectEonOwner(null)).join(",") === "no-owner");
check("a list is not a config", codes(inspectEonOwner([1, 2])).join(",") === "no-owner");

// 4. Fleet shapes.
const fleet = inspectEonOwner({
  owner: { name: "Noah Hayes" },
  agents: { entries: { main: {}, research: {}, ops: {} } },
  profiles: { work: {}, personal: {} },
  tenants: { acme: {} },
  channels: { telegram: { accounts: { a: {}, b: {} } } },
});
check(
  "a roster, profiles, tenancy and a second account are each reported",
  codes(fleet).join(",") === "fleet-agents,profiles,tenancy,second-account",
  codes(fleet).join(","),
);
const fleetLine = fleet.findings.find((finding) => finding.code === "fleet-agents")?.message ?? "";
check("the roster finding names the count and the keys", fleetLine.includes("3 agents") && fleetLine.includes("research"), fleetLine);
check(
  "a single default agent is not a fleet",
  !codes(inspectEonOwner({ owner: { name: "N" }, agents: { entries: { main: {} } } })).includes("fleet-agents"),
);
check(
  "an empty roster is not a fleet",
  !codes(inspectEonOwner({ owner: { name: "N" }, agents: { entries: {} } })).includes("fleet-agents"),
);
check(
  "a single profile key is not several profiles",
  !codes(inspectEonOwner({ owner: { name: "N" }, profiles: { work: {} } })).includes("profiles"),
);

// 5. Order: the missing owner is reported before the shapes that follow from it.
const ordered = inspectEonOwner({ agents: { entries: { a: {}, b: {} } } });
check("no-owner comes first", codes(ordered)[0] === "no-owner", codes(ordered).join(","));

// 6. Reading a file never throws, and never reports a parse failure as a finding.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eon-owner-e2e-"));
const good = path.join(dir, "eon.json");
fs.writeFileSync(good, JSON.stringify(hisConfig));
const fromDisk = inspectEonOwnerFile(good, (file) => fs.readFileSync(file, "utf8"));
check("a config file on disk resolves the same owner", fromDisk.owner?.name === "Noah Hayes");
check("the default reader reads the file", inspectEonOwnerFile(good).owner?.name === "Noah Hayes");
const missing = inspectEonOwnerFile(path.join(dir, "absent.json"));
check("a missing file is silent, not an error", missing.findings.length === 0 && missing.owner === undefined);
const broken = path.join(dir, "broken.json");
fs.writeFileSync(broken, '{ "owner": { "name": "Noah" ');
check(
  "unparseable JSON is the loader's business, not a finding",
  inspectEonOwnerFile(broken, (file) => fs.readFileSync(file, "utf8")).findings.length === 0,
);
check(
  "a file with no owner reports it",
  (() => {
    const p = path.join(dir, "noowner.json");
    fs.writeFileSync(p, "{}");
    return codes(inspectEonOwnerFile(p, (file) => fs.readFileSync(file, "utf8"))).join(",") === "no-owner";
  })(),
);

// 7. Log lines are greppable and prefixed.
const lines = formatEonOwnerFindings(fleet);
check("every log line carries the prefix and the code", lines.length === 4 && lines.every((line) => line.startsWith("config is not one owner's (")), lines[0]);

// 8. What a startup pass reports: fleet shapes, not the missing owner block.
check(
  "startup reports the four fleet shapes and drops nothing else",
  formatFleetFindings(fleet).length === 4,
  String(formatFleetFindings(fleet).length),
);
check("startup says nothing about a config that is merely ownerless", formatFleetFindings(bare).length === 0);
check(
  "startup still names a roster when there is no owner block either",
  formatFleetFindings(inspectEonOwner({ agents: { entries: { a: {}, b: {} } } })).length === 1,
);

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
