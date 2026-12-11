"""Break each agent behaviour on purpose in a throwaway copy and show the named test fail.

A test that cannot fail proves nothing, so this is the check on the checks: for every
behaviour in eon/agent/capabilities.py there is one line here, one mutation, and one test
that must go red. Run it with `python3 tools/agent_red_green.py`; the run is recorded in
design/evidence/agent_tests_red_green.txt.
"""
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

MUTATIONS = [
    ("a run that stops without a report is labelled, not passed off as done",
     "eon/agent/loop.py",
     'record["status"] = "DONE_WITHOUT_REPORT"',
     'record["status"] = "DONE"',
     "tests.test_agent_loop.TestLoop.test_text_without_a_report_ends_the_run_and_is_labelled"),
    ("the step cap is enforced",
     "eon/agent/loop.py",
     'while record["steps"] < record["max_steps"] and toolbox.finished is None:',
     'while record["steps"] < record["max_steps"] + 10 and toolbox.finished is None:',
     "tests.test_agent_loop.TestLoop.test_step_cap_stops_a_loop_that_never_reports"),
    ("a missing key is refused before anything is sent",
     "eon/agent/cli.py",
     "    if not key:",
     "    if False:",
     "tests.test_agent_cli.TestAgentCli.test_no_key_refuses_before_any_request"),
    ("a ledger refusal comes back to the model as an error result",
     "eon/agent/tools.py",
     "        except core.EonError as e:",
     "        except ZeroDivisionError as e:",
     "tests.test_agent_tools.TestToolbox.test_ledger_refusal_becomes_an_error_result"),
    ("every tool call reaches the audit log",
     "eon/agent/loop.py",
     '                store.audit("eon-agent", "tool.call",',
     '                (lambda **k: None)("eon-agent", "tool.call",',
     "tests.test_agent_loop.TestLoop.test_every_step_is_in_the_audit_chain"),
    ("usage is summed across the calls in a run",
     "eon/agent/loop.py",
     "            usage = usage.plus(turn.usage)",
     "            usage = turn.usage",
     "tests.test_agent_cli.TestAgentCli.test_a_whole_run_through_the_real_request_path"),
    ("an unpriced model is unknown, not free",
     "eon/agent/model.py",
     "    if not price:\n        return None",
     "    if not price:\n        return 0.0",
     "tests.test_agent_model.TestCost.test_unpriced_model_is_unknown_not_zero"),
    ("a run left RUNNING by a dead process is marked INTERRUPTED on resume",
     "eon/agent/loop.py",
     '        if record["status"] == "RUNNING":',
     '        if False:',
     "tests.test_agent_loop.TestResume.test_interrupted_run_is_marked_and_resumes"),
    ("the price table says where its numbers came from",
     "eon/agent/prices.json",
     '  "source": "https://platform.openai.com/docs/pricing",\n',
     "",
     "tests.test_agent_model.TestCost.test_the_shipped_price_table_says_where_it_came_from_and_when"),
    ("a tick that runs nothing names the goal that is waiting and how to run it now",
     "eon/cli.py",
     'or _nothing_due(store, args.goal)',
     'or "nothing due"',
     "tests.test_cli.TestCli.test_nothing_due_names_the_goal_and_the_way_to_run_it"),
    ("a provider error is one line, not the provider's JSON body",
     "eon/agent/model.py",
     'message = " ".join(message.split())[:300]',
     'message = raw',
     "tests.test_agent_model.TestTransport.test_a_provider_error_is_one_line_with_its_message_and_no_json"),
    ("zero tokens say nothing was billed, not $0.00",
     "eon/agent/model.py",
     'return f"{tokens}; nothing was billed (no model call completed)"',
     'return f"{tokens}; $0.00 at the prices in eon/agent/prices.json"',
     "tests.test_agent_model.TestCost.test_zero_usage_says_nothing_was_billed_rather_than_zero_dollars"),
    ("the browser demo bundle matches the sources it was built from",
     "docs/eon_bundle.json",
     '"core.py":',
     '"core.pyx":',
     "tests.test_capabilities.TestPublishedRoot.test_the_browser_bundle_matches_the_sources"),
]


def run_test(tree, target):
    return subprocess.run([sys.executable, "-m", "unittest", target], cwd=tree,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)


def main():
    print("EON agent: red-then-green evidence")
    print(f"{len(MUTATIONS)} behaviours, one deliberate break each, in a copy of this tree.")
    print("A green baseline first: the tests pass before anything is broken.\n")
    failures = 0
    for name, path, old, new, target in MUTATIONS:
        tree = tempfile.mkdtemp(prefix="eon-redgreen-")
        try:
            dst = os.path.join(tree, "EON")
            shutil.copytree(ROOT, dst, ignore=shutil.ignore_patterns(".git", "__pycache__", "*.pyc"))
            baseline = run_test(dst, target)
            if baseline.returncode != 0:
                print(f"BASELINE FAILED  {name}\n{baseline.stdout[-800:]}")
                failures += 1
                continue
            full = os.path.join(dst, path)
            with open(full, encoding="utf-8") as f:
                source = f.read()
            if old not in source:
                print(f"COULD NOT APPLY  {name}: {path} does not contain the line to break")
                failures += 1
                continue
            with open(full, "w", encoding="utf-8") as f:
                f.write(source.replace(old, new, 1))
            broken = run_test(dst, target)
            if broken.returncode == 0:
                print(f"STILL GREEN  {name}: {target} did not notice")
                failures += 1
                continue
            reason = ""
            for line in broken.stdout.splitlines():
                if line.startswith(("FAIL:", "ERROR:")) or "AssertionError" in line:
                    reason = line.strip()
                    break
            print(f"RED -> GREEN  {name}\n              {path}: broke one line\n              {target}\n              {reason[:160]}")
        finally:
            shutil.rmtree(tree, ignore_errors=True)
    print()
    print("every behaviour has a test that fails when the behaviour is removed" if not failures
          else f"{failures} behaviour(s) are not covered by a test that can fail")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
