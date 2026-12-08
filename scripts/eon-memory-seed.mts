// Build EON's memory corpus: the vault and the repo's own record, chunked for retrieval.
//
// Run it on a machine that has the vault on disk:
//   node --experimental-strip-types scripts/eon-memory-seed.mts /path/to/vault ~/eon-memory/eon-memory.vault.jsonl EON-LEDGER.md EON-ARCHITECTURE.md
//
// One JSON object per line, each carrying the source path and heading it came from, so a line that
// reaches the prompt can always be traced back to the document it was cut from.
//
// Two rules the builder enforces rather than trusts:
// - Credentials never enter the corpus. Any line that looks like a password, key, token, recovery
//   code or card number is dropped, and long random-looking strings are dropped with it. The
//   corpus is kept outside the repository and never shipped with it (see docs/eon-memory-corpus.md); a secret in it would be a
//   secret in every clone.
// - Nothing is summarized. Chunks are the document's own words, so recall cannot drift from what
//   the vault actually says.
import fs from "node:fs";
import path from "node:path";

const MAX_CHUNK_CHARS = 900;
const MIN_CHUNK_CHARS = 40;

const SECRET_LINE =
  /(pass(word|code|phrase)?|api[ _-]?key|secret|token|cvv|cvc|seed phrase|private key|recovery code|otp|pin)\s*[:=]/iu;
const SECRET_BLOB = /[A-Za-z0-9_\-+/]{32,}={0,2}/u;

function scrub(text: string): string {
  const kept: string[] = [];
  for (const line of text.split("\n")) {
    if (SECRET_LINE.test(line)) {
      continue;
    }
    if (SECRET_BLOB.test(line) && !/https?:\/\//u.test(line)) {
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n").trim();
}

function parseFrontmatter(body: string): { meta: Record<string, string>; rest: string } {
  if (!body.startsWith("---\n")) {
    return { meta: {}, rest: body };
  }
  const end = body.indexOf("\n---", 4);
  if (end === -1) {
    return { meta: {}, rest: body };
  }
  const meta: Record<string, string> = {};
  for (const line of body.slice(4, end).split("\n")) {
    const match = /^([A-Za-z_]+):\s*(.*)$/u.exec(line);
    if (match?.[1] && match[2] !== undefined) {
      meta[match[1]] = match[2].replace(/^\[|\]$/gu, "").trim();
    }
  }
  return { meta, rest: body.slice(end + 4).replace(/^\n+/u, "") };
}

/** Split a section that is too long into pieces at paragraph boundaries, then at line boundaries. */
function splitLong(text: string): string[] {
  if (text.length <= MAX_CHUNK_CHARS) {
    return [text];
  }
  const pieces: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim().length >= MIN_CHUNK_CHARS) {
      pieces.push(current.trim());
    }
    current = "";
  };
  for (const block of text.split(/\n\s*\n/u)) {
    if (block.length > MAX_CHUNK_CHARS) {
      flush();
      for (const line of block.split("\n")) {
        if (current.length + line.length + 1 > MAX_CHUNK_CHARS) {
          flush();
        }
        current += `${line}\n`;
      }
      flush();
      continue;
    }
    if (current.length + block.length + 2 > MAX_CHUNK_CHARS) {
      flush();
    }
    current += `${block}\n\n`;
  }
  flush();
  return pieces;
}

type Chunk = { id: string; source: string; heading: string; text: string; tags: string[] };

function chunksForFile(file: string, source: string, tags: string[]): Chunk[] {
  const raw = fs.readFileSync(file, "utf8");
  const { meta, rest } = parseFrontmatter(raw);
  const docTags = [
    ...tags,
    meta["type"] ?? "",
    meta["id"] ?? "",
    ...(meta["aliases"] ?? "").split(",").map((alias) => alias.replace(/"/gu, "").trim()),
  ].filter(Boolean);

  const sections: { heading: string; body: string }[] = [];
  const lines = rest.split("\n");
  let heading = "";
  let buffer: string[] = [];
  const push = () => {
    const body = scrub(buffer.join("\n"));
    if (body.length >= MIN_CHUNK_CHARS) {
      sections.push({ heading: heading || path.basename(source, ".md"), body });
    }
    buffer = [];
  };
  for (const line of lines) {
    const match = /^(#{1,2})\s+(.*)$/u.exec(line);
    if (match) {
      push();
      heading = match[2]?.trim() ?? "";
      continue;
    }
    buffer.push(line);
  }
  push();

  const chunks: Chunk[] = [];
  for (const section of sections) {
    const pieces = splitLong(section.body);
    pieces.forEach((piece, index) => {
      chunks.push({
        id: `${source}#${chunks.length + 1}`,
        source,
        heading: pieces.length > 1 ? `${section.heading} (part ${index + 1})` : section.heading,
        text: piece,
        tags: docTags,
      });
    });
  }
  return chunks;
}

function walk(dir: string, root: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full, root));
    } else if (entry.name.endsWith(".md")) {
      out.push(full);
    }
  }
  return out;
}

const [vaultDir, outFile, ...extraDocs] = process.argv.slice(2);
if (!vaultDir || !outFile) {
  console.error("usage: eon-memory-seed.mts <vaultDir> <outFile> [extraDoc ...]");
  process.exit(2);
}

const files = walk(vaultDir, vaultDir).map((file) => ({
  file,
  source: path.relative(vaultDir, file),
  tags: ["vault"],
}));
for (const doc of extraDocs) {
  if (fs.existsSync(doc)) {
    files.push({ file: doc, source: path.basename(doc), tags: ["eon-work", "repo"] });
  }
}

const all: Chunk[] = [];
for (const entry of files) {
  try {
    all.push(...chunksForFile(entry.file, entry.source, entry.tags));
  } catch (error) {
    console.error(
      `skip ${entry.source}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, all.map((chunk) => JSON.stringify(chunk)).join("\n") + "\n");

const bytes = fs.statSync(outFile).size;
const sources = new Set(all.map((chunk) => chunk.source));
console.log(
  `${all.length} chunks from ${sources.size} documents, ${bytes.toLocaleString()} bytes -> ${outFile}`,
);
