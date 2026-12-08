/**
 * Check that every named import has a matching export where it comes from.
 *
 * A rename pass that rewrote call sites but missed a definition leaves a tree that parses and then
 * fails to build, one symbol at a time. This walks the source tree, resolves each relative import to
 * the file it names, and reports every imported name the target does not export.
 *
 *   node --experimental-strip-types ./scripts/eon-import-export-check.mts [--quiet]
 *
 * Exit code 1 when something is missing, so it can be run as a gate.
 */
import fs from "node:fs";
import path from "node:path";

const ROOTS = ["src", "scripts", "packages", "test", "apps/shared", "ui/src"];
const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".git", "coverage"]);
const EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".mjs"];

const IMPORT_RE = /import\s+(?:type\s+)?(?:[\w$*{}\s,]+?\s+from\s+)?["']([^"']+)["']/gu;
const NAMED_RE = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/gu;

function collectFiles(): string[] {
  const out: string[] = [];
  for (const root of ROOTS) {
    if (!fs.existsSync(root)) {
      continue;
    }
    const stack = [root];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) {
            stack.push(path.join(dir, entry.name));
          }
          continue;
        }
        if (EXTENSIONS.includes(path.extname(entry.name))) {
          out.push(path.join(dir, entry.name));
        }
      }
    }
  }
  return out;
}

function resolveSpecifier(fromFile: string, spec: string): string | null {
  if (!spec.startsWith(".")) {
    return null;
  }
  const base = path.normalize(path.join(path.dirname(fromFile), spec));
  const candidates = [base, ...EXTENSIONS.map((ext) => base + ext)];
  // A directory import resolves to its index file.
  candidates.push(...EXTENSIONS.map((ext) => path.join(base, `index${ext}`)));
  if (base.endsWith(".js")) {
    const stem = base.slice(0, -3);
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`);
  }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

const exportCache = new Map<string, { names: Set<string>; star: boolean }>();
function exportsOf(file: string): { names: Set<string>; star: boolean } {
  const cached = exportCache.get(file);
  if (cached) {
    return cached;
  }
  const text = fs.readFileSync(file, "utf8");
  const names = new Set<string>();
  let star = false;
  const patterns = [
    /export\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gu,
    /export\s+(?:declare\s+)?(?:const\s+)?(?:const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gu,
    /export\s+default\s+(?:async\s+)?(?:function|class)?\s*([A-Za-z_$][\w$]*)?/gu,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      if (match[1]) {
        names.add(match[1]);
      }
    }
  }
  // `export const { a, b: c } = ...` exports a and c: the destructured bindings are the exports.
  for (const match of text.matchAll(/export\s+(?:const|let|var)\s*\{([^}]*)\}/gu)) {
    for (const part of match[1].split(",")) {
      const pieces = part.trim().split(":");
      const name = (pieces[1] ?? pieces[0]).trim().replace(/=.*$/u, "").trim();
      if (/^[A-Za-z_$][\w$]*$/u.test(name)) {
        names.add(name);
      }
    }
  }
  for (const match of text.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/gu)) {
    for (const part of match[1].split(",")) {
      // A re-export block marks individual entries type-only: `export { type X, Y } from "..."`.
      const pieces = part.trim().replace(/^type\s+/u, "").split(/\s+as\s+/u);
      const exported = (pieces[1] ?? pieces[0]).trim();
      if (exported) {
        names.add(exported);
      }
    }
  }
  if (/export\s+(?:type\s+)?\*\s+(?:from|as)/gu.test(text)) {
    star = true;
  }
  const result = { names, star };
  exportCache.set(file, result);
  return result;
}

const problems: string[] = [];
let checked = 0;
for (const file of collectFiles()) {
  const text = fs.readFileSync(file, "utf8");
  for (const match of text.matchAll(NAMED_RE)) {
    const target = resolveSpecifier(file, match[2]);
    if (!target) {
      continue;
    }
    const { names, star } = exportsOf(target);
    if (star) {
      continue;
    }
    for (const part of match[1].split(",")) {
      const raw = part.trim();
      if (!raw || raw.startsWith("type ") && raw.includes(" as ")) {
        // A type-only re-alias still has to exist, but it is checked below on its imported name.
      }
      const imported = raw.replace(/^type\s+/u, "").split(/\s+as\s+/u)[0]?.trim();
      if (!imported) {
        continue;
      }
      checked += 1;
      if (!names.has(imported)) {
        problems.push(`${file}: imports ${imported} from ${match[2]} (${target}) but that file does not export it`);
      }
    }
  }
}

const quiet = process.argv.includes("--quiet");
for (const problem of problems) {
  console.log(problem);
}
console.log(`\nimported names checked ${checked} | missing exports ${problems.length}`);
process.exit(problems.length === 0 ? 0 : 1);
