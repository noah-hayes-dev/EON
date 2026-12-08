import { Type } from "typebox";
import { resolveStateDir } from "../../config/state-dir.js";
import {
  beginTask,
  closeLoop,
  endTask,
  openLoop,
  readSelfState,
  recordAction,
  selfStateStore,
  type SelfActionOutcome,
} from "../self-state.js";
import { composeAndRecordReport, type ReportOutcome } from "../self-report.js";
import { stringEnum } from "../schema/typebox.js";
import { type AnyAgentTool, ToolInputError, jsonResult } from "./common.js";

/**
 * The tool that makes EON's self-state real.
 *
 * Why a tool and not prompt text: the journal is only worth having if the agent writes to it while
 * it works. A section that says "remember what you are doing" is a suggestion; a tool the agent has
 * to call to record an action, with the expectation and the check, is the difference between a
 * history that can be read back and one that has to be reconstructed.
 *
 * Why `report` is a verb here rather than the agent's own prose: a report that claims done with
 * nothing behind it is the failure this exists to stop, so the claim is composed by code that
 * refuses it, and the tool returns the exact lines to send.
 */
const SELF_ACTIONS = ["begin", "record", "loop_open", "loop_close", "report", "finish"] as const;
const ACTION_OUTCOMES: readonly SelfActionOutcome[] = ["worked", "failed", "unknown"];
const REPORT_OUTCOMES: readonly ReportOutcome[] = ["done", "failed", "blocked", "progress"];

const SelfStateToolSchema = Type.Object({
  action: stringEnum(SELF_ACTIONS, {
    description:
      "begin when you start a piece of work; record after every real action; loop_open for something started and not finished; loop_close when it is finished or handed back; report when you are telling him what happened; finish when the whole task is done.",
  }),
  text: Type.Optional(
    Type.String({ description: "For begin and loop_open: the work, in one line, in his terms." }),
  ),
  doing: Type.Optional(Type.String({ description: "For record: what you were doing." })),
  expected: Type.Optional(
    Type.String({ description: "For record: what you expected to happen, before you looked." }),
  ),
  result: Type.Optional(
    Type.String({ description: "For record: what actually happened, as observed." }),
  ),
  outcome: Type.Optional(
    stringEnum([...ACTION_OUTCOMES, ...REPORT_OUTCOMES], {
      description:
        "For record: worked, failed or unknown. For report: done, failed, blocked or progress.",
    }),
  ),
  verifiedBy: Type.Optional(
    Type.String({
      description:
        "The check that established it: the command you ran, the URL you read, the file or the count. A worked record or a done report without this is refused.",
    }),
  ),
  unverified: Type.Optional(
    Type.Array(Type.String(), { description: "Parts of the job you could not check. Stated in the report." }),
  ),
  blocker: Type.Optional(
    Type.String({ description: "For a blocked report: what stops it, named." }),
  ),
  next: Type.Optional(Type.String({ description: "The next step, when there is one." })),
  id: Type.Optional(Type.String({ description: "For loop_close: the loop id." })),
});

export function createSelfStateTool(): AnyAgentTool {
  return {
    label: "Self state",
    name: "self_state",
    description:
      "Keep your own record of what you are doing, and report it honestly. Call begin when you start work, record after each real action with what you expected and what actually happened and the check that established it, loop_open for anything you start and do not finish, loop_close when it is done, and report to compose what he is told. A worked record or a done report with no verifiedBy is refused by the tool, not by your judgement.",
    parameters: SelfStateToolSchema,
    execute: async (_toolCallId, params) => {
      const raw = params as Record<string, unknown>;
      const store = selfStateStore(resolveStateDir());
      const verb = String(raw["action"] ?? "");
      const text = typeof raw["text"] === "string" ? raw["text"] : "";

      try {
        switch (verb) {
          case "begin": {
            if (!text.trim()) {
              throw new ToolInputError("begin needs text: the work, in one line");
            }
            const id = beginTask(store, text);
            return jsonResult({ action: "begin", id, task: text.trim() });
          }
          case "record": {
            const outcome = String(raw["outcome"] ?? "");
            if (!ACTION_OUTCOMES.includes(outcome as SelfActionOutcome)) {
              throw new ToolInputError("record needs outcome: worked, failed or unknown");
            }
            const action = recordAction(store, {
              doing: String(raw["doing"] ?? ""),
              expected: String(raw["expected"] ?? ""),
              result: String(raw["result"] ?? ""),
              outcome: outcome as SelfActionOutcome,
              ...(typeof raw["verifiedBy"] === "string" ? { verifiedBy: raw["verifiedBy"] } : {}),
            });
            return jsonResult({
              action: "record",
              id: action.id,
              outcome: action.outcome,
              // The downgrade is reported back, so the agent sees that its claim was not accepted.
              downgraded: action.outcome !== outcome,
              verifiedBy: action.verifiedBy,
            });
          }
          case "loop_open": {
            if (!text.trim()) {
              throw new ToolInputError("loop_open needs text");
            }
            const id = openLoop(store, text);
            return jsonResult({ action: "loop_open", id, text: text.trim() });
          }
          case "loop_close": {
            const id = typeof raw["id"] === "string" ? raw["id"].trim() : "";
            if (!id) {
              throw new ToolInputError("loop_close needs the loop id");
            }
            closeLoop(store, id);
            return jsonResult({ action: "loop_close", id });
          }
          case "report": {
            const outcome = String(raw["outcome"] ?? "");
            if (!REPORT_OUTCOMES.includes(outcome as ReportOutcome)) {
              throw new ToolInputError("report needs outcome: done, failed, blocked or progress");
            }
            const result = composeAndRecordReport(store, {
              what: String(raw["text"] ?? raw["doing"] ?? ""),
              outcome: outcome as ReportOutcome,
              ...(typeof raw["verifiedBy"] === "string" ? { verifiedBy: raw["verifiedBy"] } : {}),
              unverified: Array.isArray(raw["unverified"])
                ? (raw["unverified"] as unknown[]).map(String)
                : [],
              ...(typeof raw["blocker"] === "string" ? { blocker: raw["blocker"] } : {}),
              ...(typeof raw["next"] === "string" ? { next: raw["next"] } : {}),
            });
            if (!result.ok) {
              throw new ToolInputError(result.reason);
            }
            // The lines are the message. Send them as they are; they already carry the check and
            // whatever stayed unverified.
            return jsonResult({ action: "report", lines: result.lines });
          }
          case "finish": {
            endTask(store);
            const state = readSelfState(store);
            return jsonResult({ action: "finish", openLoops: state.openLoops.map((loop) => loop.text) });
          }
          default:
            throw new ToolInputError(
              "action must be one of begin, record, loop_open, loop_close, report, finish",
            );
        }
      } catch (error) {
        if (error instanceof ToolInputError) {
          throw error;
        }
        throw new ToolInputError(error instanceof Error ? error.message : String(error));
      }
    },
  };
}
