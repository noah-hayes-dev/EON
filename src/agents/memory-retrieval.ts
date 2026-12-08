/**
 * Lexical retrieval over EON's memory corpus.
 *
 * Why not embeddings: an embedding call is a network round trip, a model dependency, a cost and a
 * thing that can fail silently mid-turn. For a corpus of a few hundred chunks that describe one
 * person's history, plain BM25 over normalized tokens finds the right chunk, runs in microseconds,
 * and can be tested without anything installed. If the corpus ever grows past what lexical
 * retrieval handles, this module is the seam to replace, and the rest of the prompt path stays.
 *
 * Two details that matter more than the ranking maths:
 * - Arabic normalization. The same word arrives with and without hamza, with ta marbuta or ha, with
 *   diacritics or without. Without normalization the Arabic half of the corpus is invisible to an
 *   Arabic question.
 * - Diversity and a byte budget. Six chunks from one long document is a worse prompt than six
 *   chunks from six documents, and the budget is what keeps recall from crowding out the turn.
 */

export type MemoryChunk = {
  id: string;
  /** Path of the document this came from, relative to the vault root. */
  source: string;
  heading: string;
  text: string;
  tags: string[];
};

export type RecallHit = {
  chunk: MemoryChunk;
  score: number;
};

const K1 = 1.2;
const B = 0.75;

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "was", "were", "be",
  "been", "it", "its", "this", "that", "these", "those", "with", "as", "at", "by", "from", "we",
  "he", "she", "they", "you", "i", "me", "my", "his", "her", "their", "our", "do", "does", "did",
  "what", "which", "who", "how", "when", "where", "why", "about", "into", "than", "then", "so",
  "في", "من", "على", "عن", "الى", "إلى", "ال", "و", "او", "أو", "هو", "هي", "انا", "أنا", "انت",
  "أنت", "كان", "كانت", "مع", "ده", "دي", "ايه", "إيه", "فين", "امتى", "إمتى", "ليه", "عشان",
]);

/** Fold the spelling variants Arabic arrives in, so one word is one token. */
export function normalizeArabic(text: string): string {
  return text
    .replace(/[\u064B-\u0652\u0670\u0640]/gu, "") // harakat, superscript alef, tatweel
    .replace(/[أإآٱ]/gu, "ا")
    .replace(/ى/gu, "ي")
    .replace(/ؤ/gu, "و")
    .replace(/ئ/gu, "ي")
    .replace(/ة/gu, "ه");
}

/** Lowercased word tokens, Arabic folded, stopwords and single characters dropped. */
export function tokenize(text: string): string[] {
  const folded = normalizeArabic(text.toLowerCase());
  const words = folded.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.filter((word) => word.length > 1 && !STOPWORDS.has(word));
}

function termFrequencies(tokens: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of tokens) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return counts;
}

type Indexed = {
  chunk: MemoryChunk;
  tf: Map<string, number>;
  length: number;
};

export type MemoryIndex = {
  entries: Indexed[];
  df: Map<string, number>;
  averageLength: number;
};

/**
 * Build the index. The heading and tags are folded into the indexed text once, which makes a chunk
 * match on the thing it is about even when its body words differ.
 */
export function buildMemoryIndex(chunks: readonly MemoryChunk[]): MemoryIndex {
  const entries: Indexed[] = [];
  const df = new Map<string, number>();
  let totalLength = 0;
  for (const chunk of chunks) {
    const tokens = tokenize(`${chunk.heading} ${chunk.heading} ${chunk.tags.join(" ")} ${chunk.text}`);
    if (tokens.length === 0) {
      continue;
    }
    const tf = termFrequencies(tokens);
    for (const term of tf.keys()) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
    entries.push({ chunk, tf, length: tokens.length });
    totalLength += tokens.length;
  }
  return {
    entries,
    df,
    averageLength: entries.length > 0 ? totalLength / entries.length : 0,
  };
}

function idf(index: MemoryIndex, term: string): number {
  const n = index.entries.length;
  const df = index.df.get(term) ?? 0;
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}

export type RetrieveOptions = {
  limit?: number;
  budgetBytes?: number;
  /** Kept for callers that still pass it; selection uses the repeat penalty instead. */
  maxPerSource?: number;
  /** Score floor, relative to the best hit, below which a chunk is not worth prompt space. */
  relativeFloor?: number;
};

const utf8Length = (text: string): number => Buffer.byteLength(text, "utf8");

/**
 * Rank chunks for a query, then choose them under a budget.
 *
 * A chunk with no query term in it scores zero and is never returned: recall that always returns
 * something is recall nobody can trust. Hits below `relativeFloor` of the best score are dropped
 * for the same reason.
 */
export function retrieveChunks(
  query: string,
  chunks: readonly MemoryChunk[],
  options: RetrieveOptions = {},
): RecallHit[] {
  const limit = Math.max(1, options.limit ?? 6);
  const budgetBytes = Math.max(0, options.budgetBytes ?? 4_000);
  const relativeFloor = options.relativeFloor ?? 0.3;

  const index = buildMemoryIndex(chunks);
  const queryTerms = [...new Set(tokenize(query))];
  if (queryTerms.length === 0 || index.entries.length === 0) {
    return [];
  }
  const idfs = new Map(queryTerms.map((term) => [term, idf(index, term)]));
  const scored = index.entries.map((entry) => {
    let score = 0;
    for (const term of queryTerms) {
      const tf = entry.tf.get(term);
      if (!tf) {
        continue;
      }
      const norm = tf + K1 * (1 - B + (B * entry.length) / (index.averageLength || 1));
      score += (idfs.get(term) ?? 0) * ((tf * (K1 + 1)) / norm);
    }
    return { chunk: entry.chunk, score };
  });
  const positive = scored.filter((hit) => hit.score > 0);
  if (positive.length === 0) {
    return [];
  }
  positive.sort((left, right) => right.score - left.score);
  const best = positive[0]?.score ?? 0;
  const floor = best * relativeFloor;

  const chosen: RecallHit[] = [];
  let used = 0;

  // Selection is plain score order under the budget, and the earlier attempt at forcing spread is
  // recorded here because it failed in a way that is easy to repeat: a hard per-document cap
  // dropped the cost table's own total line, and a per-document penalty dropped it again at the
  // fourth chunk, both times in favour of unrelated files. A question about one document deserves
  // several chunks from it. What keeps a prompt from being six chunks of one file is the relative
  // floor and the byte budget, not a rule about sources.
  for (const hit of positive) {
    if (chosen.length >= limit || hit.score < floor) {
      break;
    }
    const cost = utf8Length(hit.chunk.text);
    if (chosen.length > 0 && used + cost > budgetBytes) {
      continue;
    }
    chosen.push(hit);
    used += cost;
  }
  return chosen;
}
