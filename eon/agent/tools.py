"""The agent's whole reach: the ledger, plus one memory file in the state directory.

A tool never raises at the model: a bad argument, an unknown name or a ledger refusal comes
back as ``{"error": ...}`` so the loop can put it in front of the model and let it correct
itself. What a tool *did* is also written to the hash-chained audit log, so the run can be
checked afterwards against the report the model gave.
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Callable

from .. import core, goals, pipeline, watch

MEMORY_FILE = "MEMORY.md"


@dataclass
class Tool:
    name: str
    description: str
    parameters: dict
    handler: Callable[[dict], dict]

    def schema(self) -> dict:
        return {"name": self.name, "description": self.description, "parameters": self.parameters}


def _obj(properties: dict, required: list) -> dict:
    return {"type": "object", "properties": properties, "required": required, "additionalProperties": False}


class Toolbox:
    def __init__(self, store, fetcher=None):
        self.store = store
        self.fetcher = fetcher or watch.default_fetcher
        self.finished = None  # set by the report tool; the loop stops when it is set
        self.calls = []       # (name, ok) in order, for the run record
        self.tools = {t.name: t for t in self._build()}

    def schema(self) -> list:
        return [t.schema() for t in self.tools.values()]

    def call(self, name: str, arguments) -> dict:
        tool = self.tools.get(name)
        if tool is None:
            self.calls.append((name, False))
            return {"error": f"no tool named {name!r}", "tools": sorted(self.tools)}
        if not isinstance(arguments, dict):
            self.calls.append((name, False))
            return {"error": f"{name} takes a JSON object of arguments, not {type(arguments).__name__}"}
        try:
            result = tool.handler(arguments)
        except core.EonError as e:
            self.calls.append((name, False))
            return {"error": str(e)}
        except (KeyError, TypeError, ValueError) as e:
            self.calls.append((name, False))
            return {"error": f"{name} could not use those arguments: {e}"}
        self.calls.append((name, True))
        return result

    # ---- the tools -------------------------------------------------------------
    def _build(self) -> list:
        return [
            Tool("add_goal",
                 "Add a goal to the local ledger. It starts RUNNING and is checked on its interval.",
                 _obj({"text": {"type": "string", "description": "the goal in plain words"},
                       "source": {"type": "string", "enum": list(goals.SOURCES),
                                  "description": "hn = a Hacker News search, wikipedia = a page's edit history, feed = an RSS or Atom URL"},
                       "arg": {"type": "string", "description": "the search words, the page title, or the feed URL"},
                       "every": {"type": "string", "enum": list(core.EVERY), "description": "how often to check"}},
                      ["text", "source", "arg"]),
                 self._add_goal),
            Tool("tick",
                 "Run one check for a goal now and return the three-line report it wrote.",
                 _obj({"goal_id": {"type": "string"}}, ["goal_id"]),
                 self._tick),
            Tool("last_report",
                 "The last report stored for a goal, without running anything.",
                 _obj({"goal_id": {"type": "string"}}, ["goal_id"]),
                 self._last_report),
            Tool("list_goals",
                 "Every goal in the ledger with its state and next check.",
                 _obj({}, []),
                 self._list_goals),
            Tool("remember",
                 "Append one note to this agent's memory file. It is there on the next run.",
                 _obj({"note": {"type": "string"}}, ["note"]),
                 self._remember),
            Tool("recall",
                 "Read back the notes in this agent's memory file.",
                 _obj({}, []),
                 self._recall),
            Tool("report",
                 "Finish this run. Call this exactly once, when you have nothing left to check.",
                 _obj({"did": {"type": "string", "description": "what you actually did, only what you actually did"},
                       "found": {"type": "string", "description": "what you saw or what changed"},
                       "needs": {"type": "string", "description": "what the person must decide or do, or 'Nothing.'"}},
                      ["did", "found", "needs"]),
                 self._report),
        ]

    def _add_goal(self, a: dict) -> dict:
        text = (a.get("text") or "").strip()
        source = (a.get("source") or "").strip()
        arg = (a.get("arg") or "").strip()
        every = (a.get("every") or "daily").strip()
        gid = goals.add_goal(self.store, text, source, arg, every)
        self.store.audit("eon-agent", "tool.add_goal", {"goal": gid, "source": source, "every": every})
        return {"goal_id": gid, "text": text, "source": source, "arg": arg, "every": every,
                "next": "call tick with this goal_id to run the first check now"}

    def _tick(self, a: dict) -> dict:
        gid = (a.get("goal_id") or "").strip()
        goal = goals.get_goal(self.store, gid)
        if goal["state"] != "RUNNING":
            raise core.InvalidInput(f"goal {gid} is {goal['state']}, so nothing will run"
                                    + (f" ({goal['state_reason']})" if goal["state_reason"] else ""))
        with self.store.db:
            self.store.db.execute("UPDATE goals SET next_due_ts=? WHERE id=?", (core.now(), gid))
        res = pipeline.tick(self.store, self.fetcher, only=gid)
        if not res["reports"]:
            raise core.InvalidInput(f"goal {gid} was not run: it is not due and not RUNNING")
        report = res["reports"][0]
        self.store.audit("eon-agent", "tool.tick", {"goal": gid, "report": report["report_id"],
                                                    "interrupted_recovered": res["interrupted_recovered"]})
        return {"goal_id": gid, "report_id": report["report_id"], "did": report["did"],
                "found": report["found"], "needs": report["needs"]}

    def _last_report(self, a: dict) -> dict:
        gid = (a.get("goal_id") or "").strip()
        goals.get_goal(self.store, gid)
        row = self.store.db.execute("SELECT * FROM reports WHERE goal_id=? ORDER BY ts DESC LIMIT 1", (gid,)).fetchone()
        if row is None:
            return {"goal_id": gid, "report": None, "note": "no report yet: run tick to make one"}
        return {"goal_id": gid, "report": {"did": row["did"], "found": row["found"], "needs": row["needs"]}}

    def _list_goals(self, a: dict) -> dict:
        rows = goals.list_goals(self.store)
        return {"goals": [{"goal_id": r["id"], "text": r["text"], "state": r["state"],
                           "source": f"{r['source_type']} {r['source_arg']}",
                           "every_seconds": r["every_seconds"]} for r in rows]}

    def _memory_path(self) -> str:
        return os.path.join(self.store.state_dir, MEMORY_FILE)

    def _remember(self, a: dict) -> dict:
        note = (a.get("note") or "").strip()
        if not note:
            raise core.InvalidInput("note is empty")
        path = self._memory_path()
        with open(path, "a", encoding="utf-8") as f:
            f.write(f"- {note}\n")
        self.store.audit("eon-agent", "tool.remember", {"chars": len(note), "file": MEMORY_FILE})
        return {"saved": True, "file": MEMORY_FILE, "note": note}

    def _recall(self, a: dict) -> dict:
        path = self._memory_path()
        if not os.path.exists(path):
            return {"file": MEMORY_FILE, "notes": "", "note": "the memory file is empty"}
        with open(path, encoding="utf-8") as f:
            return {"file": MEMORY_FILE, "notes": f.read()}

    def _report(self, a: dict) -> dict:
        did = (a.get("did") or "").strip()
        if not did:
            raise core.InvalidInput("did is empty: say what you actually did")
        self.finished = {"did": did,
                         "found": (a.get("found") or "").strip() or "Nothing.",
                         "needs": (a.get("needs") or "").strip() or "Nothing."}
        return {"accepted": True, "note": "the run is finished; stop here"}


def dumps(result: dict) -> str:
    return json.dumps(result, sort_keys=True, ensure_ascii=False)
