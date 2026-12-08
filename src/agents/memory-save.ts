/**
 * The write side of EON's own memory store, without any tool-framework imports.
 *
 * Why this is a separate module from the tool: the tool file has to import typebox to declare a
 * schema, and a schema import cannot be executed without the full dependency tree. The part that
 * can lose data - validation, append, supersede - lives here, where it can be run and tested
 * directly. The tool is a thin adapter over this function and nothing else.
 *
 * Validation is strict on purpose. A fact with no words behind it ("said") is refused, because a
 * fact without provenance cannot be told apart from a guess later. An unknown source is refused
 * rather than defaulted, because defaulting to user_told would let the agent put its own
 * conclusion in the user's mouth.
 */
import {
  appendMemoryFact,
  readMemoryFacts,
  supersedeMemoryFact,
  type MemoryFact,
  type MemoryFactSource,
  type MemoryStore,
} from "./memory-store.js";

export type MemorySaveInput = {
  subject: string;
  fact: string;
  source: string;
  said: string;
  /** Id of a current fact this one replaces. */
  supersede?: string;
};

export type MemorySaveOutcome = {
  action: "saved" | "superseded";
  fact: MemoryFact;
  /** The fact id that stopped being current, when this call replaced one. */
  replaced?: string;
};

const SOURCES: readonly MemoryFactSource[] = ["user_told", "agent_inference"];

function requireText(value: string | undefined, name: string, hint: string): string {
  const text = (value ?? "").trim();
  if (!text) {
    throw new Error(`${name} is required: ${hint}`);
  }
  return text;
}

/**
 * Store one fact, or replace an existing one.
 *
 * Throws on invalid input; the tool adapter turns that into a tool error the model can read and
 * correct in the same turn, rather than a silent no-op it would then report as saved.
 */
export function executeMemorySave(
  store: MemoryStore,
  input: MemorySaveInput,
  now?: Date,
): MemorySaveOutcome {
  const source = (input.source ?? "").trim();
  if (!SOURCES.includes(source as MemoryFactSource)) {
    throw new Error(`source must be one of ${SOURCES.join(", ")}; got ${source || "nothing"}`);
  }
  const subject = requireText(input.subject, "subject", "a short label for what the fact is about");
  const fact = requireText(input.fact, "fact", "the fact itself, in one sentence");
  const said = requireText(input.said, "said", "quote the words this came from");

  const target = input.supersede?.trim();
  if (!target) {
    return {
      action: "saved",
      fact: appendMemoryFact(store, { subject, fact, source: source as MemoryFactSource, said, now }),
    };
  }
  // Checked before the append so a wrong id fails without writing a duplicate fact.
  if (!readMemoryFacts(store).some((entry) => entry.id === target)) {
    throw new Error(`no current memory fact with id ${target}; nothing was written`);
  }
  return {
    action: "superseded",
    replaced: target,
    fact: supersedeMemoryFact(store, target, {
      subject,
      fact,
      source: source as MemoryFactSource,
      said,
      now,
    }),
  };
}

/**
 * Read the tool call's arguments into a validated input.
 *
 * Lives here rather than in the tool file so the argument handling the model depends on can be
 * executed directly: a missing field has to produce a message the model can act on in the same
 * turn, and that behaviour is worth testing rather than reading.
 */
export function parseMemorySaveInput(raw: Record<string, unknown>): MemorySaveInput {
  const text = (key: string): string | undefined => {
    const value = raw[key];
    return typeof value === "string" ? value.trim() : undefined;
  };
  const subject = text("subject");
  const fact = text("fact");
  const said = text("said");
  if (!subject) {
    throw new Error("subject is required: a short label for what the fact is about");
  }
  if (!fact) {
    throw new Error("fact is required: the fact itself, in one sentence");
  }
  if (!said) {
    throw new Error("said is required: quote the words this came from");
  }
  return {
    subject,
    fact,
    said,
    source: text("source") ?? "user_told",
    supersede: text("supersede"),
  };
}
