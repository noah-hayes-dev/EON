"""The loop: model call, tool call, tool result, again, until a report or the step cap.

One run is one goal. Every model reply and every tool call is appended to the ledger's
hash-chained audit log, and the conversation is saved after each step, so a run that is cut
off (closed laptop, killed process) is marked INTERRUPTED and can be resumed from its last
tool result instead of starting over.

What this loop is not: it is not the EON bot. There are no chat channels, no shell, no
approval queue and no self-improvement here. The tools in ``tools.py`` are the whole reach.
"""
from __future__ import annotations

import json
import os

from .. import core
from . import model as model_mod
from .tools import Toolbox, dumps

MAX_STEPS = 8

SYSTEM_PROMPT = """You are EON. One person gave you one goal. You check a public source and tell them what changed.

You can add goals to a local ledger, run one check now, read the last report, list the goals, keep notes in a memory file, and finish by reporting.

Rules, in order:
1. Only say you checked something if you ran the tick tool and it returned a report. Never describe a check you did not run.
2. When a tool returns an error, do not pretend it worked. Either try a different way or put it in "needs".
3. Finish by calling the report tool exactly once, with three things: did (what you actually did), found (what you saw or what changed), needs (what the person must decide or do, or "Nothing.").
4. Keep "did" and "found" to what the tools returned. Do not invent items, numbers or links.
5. You have no shell, no file access outside EON's state directory, and no network beyond the ledger's own sources. If the goal needs something you cannot do, say so in "needs" instead of guessing.
"""


def runs_dir(state_dir: str) -> str:
    return os.path.join(state_dir, "runs")


def run_path(state_dir: str, run_id: str) -> str:
    return os.path.join(runs_dir(state_dir), f"{run_id}.json")


def load_run(state_dir: str, run_id: str) -> dict:
    path = run_path(state_dir, run_id)
    if not os.path.exists(path):
        raise core.InvalidInput(f"no such run: {run_id}")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def save_run(state_dir: str, record: dict) -> None:
    os.makedirs(runs_dir(state_dir), exist_ok=True)
    path = run_path(state_dir, record["run_id"])
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(record, f, indent=2, sort_keys=True)
        f.write("\n")
    os.replace(tmp, path)


def list_runs(state_dir: str) -> list:
    d = runs_dir(state_dir)
    if not os.path.isdir(d):
        return []
    out = []
    for name in sorted(os.listdir(d)):
        if not name.endswith(".json"):
            continue
        try:
            with open(os.path.join(d, name), encoding="utf-8") as f:
                out.append(json.load(f))
        except (ValueError, OSError):
            continue
    return sorted(out, key=lambda r: r.get("started_ts") or 0, reverse=True)


def _new_record(goal: str, model_name: str, max_steps: int) -> dict:
    return {"run_id": core.new_id("run"), "goal": goal, "model": model_name,
            "started_ts": core.now(), "updated_ts": core.now(), "status": "RUNNING",
            "steps": 0, "max_steps": max_steps, "usage": {"input_tokens": 0, "output_tokens": 0},
            "report": None, "error": None, "tool_calls": [],
            "messages": [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": goal}]}


def run(store, model, goal: str, max_steps: int = MAX_STEPS, fetcher=None, run_id: str = None,
        prices: dict = None) -> dict:
    """Run one goal to a report, or resume a run that was cut off. Returns the run record."""
    if run_id:
        record = load_run(store.state_dir, run_id)
        if record["status"] in ("DONE", "DONE_WITHOUT_REPORT"):
            return _result(record, prices)
        record["max_steps"] = max(record.get("max_steps") or MAX_STEPS, record["steps"] + max_steps)
        if record["status"] == "RUNNING":
            # It was left RUNNING by a process that is gone. Say so; the steps it did are kept.
            store.audit("eon-agent", "run.interrupted", {"run": record["run_id"], "steps": record["steps"]})
        record["status"] = "RUNNING"
        record["error"] = None
    else:
        goal = (goal or "").strip()
        if not goal:
            raise core.InvalidInput("the goal is empty: say what you want EON to watch and report on")
        record = _new_record(goal, getattr(model, "model", ""), max_steps)
        save_run(store.state_dir, record)
        store.audit("eon-agent", "run.start", {"run": record["run_id"], "model": record["model"],
                                               "goal": goal, "max_steps": record["max_steps"]})

    toolbox = Toolbox(store, fetcher)
    usage = model_mod.Usage(**record["usage"])
    try:
        while record["steps"] < record["max_steps"] and toolbox.finished is None:
            turn = model.complete(record["messages"], toolbox.schema())
            record["steps"] += 1
            usage = usage.plus(turn.usage)
            record["usage"] = usage.as_dict()
            record["messages"].append(turn.as_message())
            store.audit("eon-agent", "model.reply",
                        {"run": record["run_id"], "step": record["steps"], "model": turn.model,
                         "tool_calls": [c.name for c in turn.tool_calls],
                         "input_tokens": turn.usage.input_tokens, "output_tokens": turn.usage.output_tokens})
            for call in turn.tool_calls:
                result = toolbox.call(call.name, call.arguments)
                record["messages"].append({"role": "tool", "tool_call_id": call.id, "content": dumps(result)})
                record["tool_calls"].append({"step": record["steps"], "tool": call.name,
                                             "ok": "error" not in result})
                store.audit("eon-agent", "tool.call",
                            {"run": record["run_id"], "step": record["steps"], "tool": call.name,
                             "ok": "error" not in result, "arguments": call.arguments})
            record["updated_ts"] = core.now()
            save_run(store.state_dir, record)
            if not turn.tool_calls and turn.text:
                # The model stopped talking without calling report. Keep its words, but do not
                # dress them up as a three-line report it never gave.
                record["report"] = {"did": turn.text,
                                    "found": "(the model stopped without calling report)",
                                    "needs": "(nothing was reported as needing you)"}
                record["status"] = "DONE_WITHOUT_REPORT"
                break
    except model_mod.ModelError as e:
        record["status"] = "FAILED"
        record["error"] = str(e)
        record["report"] = {"did": f"Ran {record['steps']} step(s) before the model route failed.",
                            "found": "The model route refused the call, so nothing was checked and nothing changed.",
                            "needs": f"Fix the route (key, model name, base URL), then: python3 -m eon agent --resume {record['run_id']}"}
        store.audit("eon-agent", "run.failed", {"run": record["run_id"], "error": str(e)})
        record["updated_ts"] = core.now()
        save_run(store.state_dir, record)
        return _result(record, prices)

    if toolbox.finished is not None:
        record["report"] = toolbox.finished
        record["status"] = "DONE"
    elif record["status"] != "DONE_WITHOUT_REPORT":
        record["status"] = "STEP_CAP"
        record["report"] = {"did": f"Stopped after {record['max_steps']} steps without a report.",
                            "found": "The model kept calling tools and never finished.",
                            "needs": f"Run it again with more room (--max-steps), or narrow the goal: python3 -m eon agent --resume {record['run_id']}"}
    record["updated_ts"] = core.now()
    save_run(store.state_dir, record)
    store.audit("eon-agent", "run.finish", {"run": record["run_id"], "status": record["status"],
                                            "steps": record["steps"], "usage": record["usage"],
                                            "tool_calls": len(record["tool_calls"])})
    return _result(record, prices)


def _result(record: dict, prices: dict = None) -> dict:
    usage = model_mod.Usage(**record["usage"])
    prices = prices if prices is not None else model_mod.load_prices()
    return {"run_id": record["run_id"], "status": record["status"], "report": record["report"],
            "steps": record["steps"], "max_steps": record["max_steps"], "model": record["model"],
            "usage": usage.as_dict(), "cost_usd": model_mod.estimate_cost(usage, prices, record["model"]),
            "cost": model_mod.describe_cost(usage, prices, record["model"]),
            "tool_calls": record["tool_calls"], "error": record["error"]}


def render_report(report: dict) -> str:
    report = report or {}
    return (f"Did:       {report.get('did', '')}\n"
            f"Found:     {report.get('found', '')}\n"
            f"Needs you: {report.get('needs', '')}")
