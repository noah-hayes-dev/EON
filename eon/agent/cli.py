"""`eon agent ...`: the model-driven half from the command line.

Kept out of `eon/cli.py` except for one dispatch line, so the ledger's own command line and
the browser demo it is built from stay exactly as they were.
"""
from __future__ import annotations

import json
import os
import sys

from .. import core
from . import capabilities as caps
from . import loop
from . import model as model_mod

EXIT_OK, EXIT_BAD_INPUT, EXIT_INTERNAL = 0, 2, 5


def add_parser(sub):
    p = sub.add_parser("agent", help="the model-driven loop: give it a goal in one sentence (bring your own key)")
    p.add_argument("goal", nargs="?", help="what to watch and report on, in one sentence")
    p.add_argument("--model", default=os.environ.get("EON_MODEL"), help="model name (or $EON_MODEL)")
    p.add_argument("--base-url", default=os.environ.get("EON_MODEL_BASE_URL", model_mod.DEFAULT_BASE_URL),
                   help="OpenAI-compatible endpoint (or $EON_MODEL_BASE_URL)")
    p.add_argument("--max-steps", type=int, default=loop.MAX_STEPS, help=f"stop after this many model calls (default {loop.MAX_STEPS})")
    p.add_argument("--list", action="store_true", help="list runs in this state directory")
    p.add_argument("--show", metavar="RUN_ID", help="show one run: goal, status, report, tool calls, cost")
    p.add_argument("--resume", metavar="RUN_ID", help="continue a run that was cut off or stopped at the step cap")
    p.add_argument("--prices", action="store_true", help="the price table EON uses to put a number on a run")
    p.add_argument("--capabilities", action="store_true", help="what the agent half can do, with the test behind each line")
    return p


def _no_key_message() -> str:
    return ("This half needs a model key: bring your own key.\n"
            "  export EON_MODEL_API_KEY=...        your key, from whichever provider you use\n"
            "  export EON_MODEL=gpt-6.2-sol        or pass --model; `python3 -m eon agent --prices` lists the models this repo has prices for\n"
            "Nothing was sent anywhere. The ledger half needs no key:\n"
            "  python3 -m eon goal add \"New AI agent posts on Hacker News\" --hn \"ai agents\" --every hourly\n"
            "  python3 -m eon tick")


def _no_model_message() -> str:
    return ("Name the model: pass --model or set EON_MODEL.\n"
            "  python3 -m eon agent --prices    the models this repo has published prices for\n"
            "  any OpenAI-compatible endpoint works: --base-url (or EON_MODEL_BASE_URL) points elsewhere.")


def _print(args, obj, text):
    print(json.dumps(obj, indent=2, sort_keys=True) if args.json else text)


def _run_lines(result: dict) -> str:
    lines = [f"[{result['run_id']}]  {result['status']}  model {result['model'] or '(none)'}  "
             f"steps {result['steps']}/{result['max_steps']}",
             loop.render_report(result["report"]),
             f"cost:      {result['cost']}"]
    if result.get("error"):
        lines.append(f"error:     {result['error']}")
    lines.append(f"resume:    python3 -m eon agent --resume {result['run_id']}")
    return "\n".join(lines)


def run_command(args, store, fetcher=None) -> int:
    if args.prices:
        prices = model_mod.load_prices()
        obj = {"checked": prices.get("checked"), "source": prices.get("source"), "models": prices.get("models")}
        lines = [f"Prices per 1,000,000 tokens, from {prices.get('source')} checked {prices.get('checked')}:", ""]
        for name, p in sorted((prices.get("models") or {}).items()):
            lines.append(f"  {name:<20} ${p['input_per_mtok']:.2f} in   ${p['output_per_mtok']:.2f} out")
        lines += ["", "A run prints its own tokens and cost. A model that is not in this table is",
                  "reported as 'price unknown', never guessed. Edit eon/agent/prices.json to add one."]
        _print(args, obj, "\n".join(lines))
        return EXIT_OK

    if args.capabilities:
        obj = [{"name": n, "status": s, "tests": t} for n, s, t in caps.AGENT_CAPABILITIES]
        _print(args, obj, "\n".join(f"{s:<11} {n}" for n, s, t in caps.AGENT_CAPABILITIES))
        return EXIT_OK

    if args.list:
        records = loop.list_runs(store.state_dir)
        obj = [{"run_id": r["run_id"], "status": r["status"], "steps": r["steps"], "goal": r["goal"]} for r in records]
        _print(args, obj, "\n".join(f"{r['run_id']}  {r['status']:<18} steps {r['steps']}  {r['goal']}"
                                    for r in records) or "no runs yet")
        return EXIT_OK

    if args.show:
        record = loop.load_run(store.state_dir, args.show)
        prices = model_mod.load_prices()
        result = loop._result(record, prices)
        text = (f"{record['run_id']}  {record['status']}\ngoal: {record['goal']}\nmodel: {record['model']}"
                f"\nsteps: {record['steps']}\ntools: " + (", ".join(f"{c['tool']}{'' if c['ok'] else '(error)'}"
                                                                     for c in record["tool_calls"]) or "none")
                + "\n" + loop.render_report(record["report"] or {}) + f"\ncost: {result['cost']}")
        _print(args, result, text)
        return EXIT_OK

    if args.resume:
        return _run(args, store, fetcher, run_id=args.resume)

    if not args.goal:
        print("Give the agent a goal in one sentence, for example:\n"
              "  python3 -m eon agent \"Check Hacker News for new posts about AI agents every hour and tell me what changed\"\n"
              "Other commands: --list, --show RUN_ID, --resume RUN_ID, --prices, --capabilities.", file=sys.stderr)
        return EXIT_BAD_INPUT

    return _run(args, store, fetcher, run_id=None)


def _run(args, store, fetcher, run_id) -> int:
    key = os.environ.get("EON_MODEL_API_KEY", "").strip()
    if not key:
        print(_no_key_message(), file=sys.stderr)
        return EXIT_BAD_INPUT
    model_name = (args.model or "").strip()
    if not model_name:
        print(_no_model_message(), file=sys.stderr)
        return EXIT_BAD_INPUT
    if args.max_steps < 1:
        print("error: --max-steps must be at least 1", file=sys.stderr)
        return EXIT_BAD_INPUT
    try:
        model = model_mod.OpenAICompatibleModel(model_name, key, base_url=args.base_url)
        result = loop.run(store, model, args.goal or "", max_steps=args.max_steps,
                          fetcher=fetcher, run_id=run_id)
    except core.InvalidInput as e:
        print(f"error: {e}", file=sys.stderr)
        return EXIT_BAD_INPUT
    except model_mod.ModelError as e:
        print(f"error: {e}", file=sys.stderr)
        return EXIT_INTERNAL
    _print(args, result, _run_lines(result))
    return EXIT_OK if result["status"] in ("DONE", "DONE_WITHOUT_REPORT") else EXIT_INTERNAL
