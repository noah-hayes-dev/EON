"""The loop itself: a run reaches a report, records what it did, and survives being cut off."""
import json
import os
import unittest

from eon.agent import loop
from eon.agent.model import ModelError
from tests.helpers import FakeFetcher, ScriptedModel, StateCase, hn_payload, turn

GOAL = {"text": "watch AI posts", "source": "hn", "arg": "ai agents", "every": "hourly"}
FINISH = {"did": "Added a goal and ran one check.", "found": "Two posts.", "needs": "Nothing."}


def audit_actions(store):
    return [r["action"] for r in store.db.execute("SELECT action FROM audit ORDER BY id").fetchall()]


class FollowTheGoalId:
    """A model that reads the goal id out of the tool result, the way a real one has to.

    add_goal returns an id that did not exist when the conversation started, so a fixed
    script cannot know it. This one looks at what the last tool said.
    """

    model = "scripted-1"

    def __init__(self):
        self.steps = 0
        self.seen = []
        self.tools_seen = []

    def complete(self, messages, tools=None):
        self.steps += 1
        self.seen.append([dict(m) for m in messages])
        self.tools_seen.append(list(tools or []))
        if self.steps == 1:
            return turn(tools=[("add_goal", GOAL)])
        last = json.loads(messages[-1]["content"])
        if self.steps == 2:
            return turn(tools=[("tick", {"goal_id": last["goal_id"]})])
        return turn(tools=[("report", {"did": f"Ran one check on {last['goal_id']}.",
                                       "found": last["found"], "needs": last["needs"]})])


class TestLoop(StateCase):
    def test_run_adds_a_goal_ticks_it_and_reports(self):
        fetcher = FakeFetcher(hn_payload(("1", "First post"), ("2", "Second post")))
        result = loop.run(self.store, FollowTheGoalId(), "watch AI posts on Hacker News", fetcher=fetcher)
        self.assertEqual(result["status"], "DONE")
        self.assertIn("Ran one check on goal_", result["report"]["did"])
        self.assertIn("First post", result["report"]["found"])
        self.assertEqual(result["steps"], 3)
        self.assertEqual(self.store.db.execute("SELECT COUNT(*) c FROM goals").fetchone()["c"], 1)
        self.assertEqual(self.store.db.execute("SELECT COUNT(*) c FROM reports").fetchone()["c"], 1)

    def test_the_model_sees_the_tool_result_and_the_goal(self):
        gid = self._add_goal()
        model = ScriptedModel(turn(tools=[("tick", {"goal_id": gid})]),
                              turn(tools=[("report", FINISH)]))
        loop.run(self.store, model, "watch AI posts", fetcher=FakeFetcher(hn_payload(("1", "First post"))))
        first_call, second_call = model.seen[0], model.seen[1]
        self.assertEqual(first_call[0]["role"], "system")
        self.assertIn("Only say you checked something if you ran the tick tool", first_call[0]["content"])
        self.assertEqual(first_call[1], {"role": "user", "content": "watch AI posts"})
        self.assertEqual(second_call[-1]["role"], "tool")
        self.assertIn("First post", second_call[-1]["content"])

    def test_the_model_is_offered_every_tool(self):
        model = ScriptedModel(turn(tools=[("report", FINISH)]))
        loop.run(self.store, model, "watch AI posts")
        names = {t["name"] for t in model.tools_seen[0]}
        self.assertIn("tick", names)
        self.assertIn("report", names)

    def test_tool_error_is_fed_back_and_the_run_continues(self):
        model = ScriptedModel(turn(tools=[("tick", {"goal_id": "goal_nope"})]),
                              turn(tools=[("report", {"did": "Tried to check a goal that does not exist.",
                                                      "found": "The ledger refused.", "needs": "Create the goal first."})]))
        result = loop.run(self.store, model, "check something")
        self.assertEqual(result["status"], "DONE")
        tool_message = model.seen[1][-1]
        self.assertEqual(tool_message["role"], "tool")
        self.assertIn("no such goal", tool_message["content"])
        self.assertEqual(result["tool_calls"][0], {"step": 1, "tool": "tick", "ok": False})
        self.assertEqual(result["tool_calls"][1], {"step": 2, "tool": "report", "ok": True})

    def test_step_cap_stops_a_loop_that_never_reports(self):
        model = ScriptedModel(*[turn(tools=[("list_goals", {})]) for _ in range(3)])
        result = loop.run(self.store, model, "watch AI posts", max_steps=3)
        self.assertEqual(result["status"], "STEP_CAP")
        self.assertEqual(result["steps"], 3)
        self.assertIn("without a report", result["report"]["did"])
        self.assertIn("--max-steps", result["report"]["needs"])

    def test_text_without_a_report_ends_the_run_and_is_labelled(self):
        model = ScriptedModel(turn(text="I would watch Hacker News for you."))
        result = loop.run(self.store, model, "watch AI posts")
        self.assertEqual(result["status"], "DONE_WITHOUT_REPORT")
        self.assertEqual(result["report"]["did"], "I would watch Hacker News for you.")
        self.assertIn("without calling report", result["report"]["found"])

    def test_every_step_is_in_the_audit_chain(self):
        gid = self._add_goal()
        model = ScriptedModel(turn(tools=[("tick", {"goal_id": gid})]), turn(tools=[("report", FINISH)]))
        result = loop.run(self.store, model, "watch AI posts", fetcher=FakeFetcher(hn_payload(("1", "First post"))))
        ok, bad = self.store.audit_verify()
        self.assertTrue(ok, f"audit chain broke at {bad}")
        actions = audit_actions(self.store)
        for expected in ("run.start", "model.reply", "tool.call", "run.finish"):
            self.assertIn(expected, actions)
        self.assertEqual(actions.count("model.reply"), 2)
        self.assertEqual(actions.count("tool.call"), 2)

    def test_run_reports_tokens_and_cost(self):
        model = ScriptedModel(turn(tools=[("report", FINISH)], usage=(1_000_000, 100_000)), model="gpt-6.2-sol")
        result = loop.run(self.store, model, "watch AI posts")
        self.assertEqual(result["usage"], {"input_tokens": 1_000_000, "output_tokens": 100_000})
        self.assertAlmostEqual(result["cost_usd"], 3.0)
        self.assertIn("$3.0000", result["cost"])

    def test_an_unpriced_model_says_the_price_is_unknown(self):
        model = ScriptedModel(turn(tools=[("report", FINISH)], usage=(10, 10)), model="some-local-model")
        result = loop.run(self.store, model, "watch AI posts")
        self.assertIsNone(result["cost_usd"])
        self.assertIn("price unknown", result["cost"])

    def test_model_failure_is_recorded_and_resumable(self):
        model = ScriptedModel(turn(tools=[("list_goals", {})]), ModelError("the model route answered HTTP 401: bad key"))
        result = loop.run(self.store, model, "watch AI posts")
        self.assertEqual(result["status"], "FAILED")
        self.assertIn("HTTP 401", result["error"])
        self.assertIn("--resume", result["report"]["needs"])
        # the report says what happened in words; the provider's message is printed once, as the error
        self.assertNotIn("HTTP 401", result["report"]["found"])
        self.assertIn("nothing was checked", result["report"]["found"])
        self.assertIn("run.failed", audit_actions(self.store))
        resumed = loop.run(self.store, ScriptedModel(turn(tools=[("report", FINISH)])), "", run_id=result["run_id"])
        self.assertEqual(resumed["status"], "DONE")

    def test_the_transcript_is_written_and_can_be_read_back(self):
        model = ScriptedModel(turn(tools=[("report", FINISH)]))
        result = loop.run(self.store, model, "watch AI posts")
        path = loop.run_path(self.store.state_dir, result["run_id"])
        self.assertTrue(os.path.exists(path))
        record = loop.load_run(self.store.state_dir, result["run_id"])
        self.assertEqual(record["goal"], "watch AI posts")
        self.assertEqual(record["messages"][1]["content"], "watch AI posts")
        self.assertEqual([r["run_id"] for r in loop.list_runs(self.store.state_dir)], [result["run_id"]])

    def test_a_goal_with_no_text_is_refused(self):
        from eon import core
        with self.assertRaises(core.InvalidInput):
            loop.run(self.store, ScriptedModel(), "   ")

    def test_a_finished_run_is_not_run_again_by_resume(self):
        model = ScriptedModel(turn(tools=[("report", FINISH)]))
        result = loop.run(self.store, model, "watch AI posts")
        again = loop.run(self.store, ScriptedModel(), "", run_id=result["run_id"])
        self.assertEqual(again["status"], "DONE")
        self.assertEqual(again["steps"], 1)

    def _add_goal(self):
        from eon import goals
        return goals.add_goal(self.store, GOAL["text"], GOAL["source"], GOAL["arg"], GOAL["every"])


class TestResume(StateCase):
    def test_interrupted_run_is_marked_and_resumes(self):
        dying = ScriptedModel(turn(tools=[("list_goals", {})]))
        with self.assertRaises(AssertionError):
            loop.run(self.store, dying, "watch AI posts")  # the process dies on the second model call
        runs = loop.list_runs(self.store.state_dir)
        self.assertEqual(len(runs), 1)
        run_id = runs[0]["run_id"]
        self.assertEqual(runs[0]["status"], "RUNNING")
        self.assertEqual(runs[0]["steps"], 1)

        good = ScriptedModel(turn(tools=[("add_goal", GOAL)]), turn(tools=[("report", FINISH)]))
        result = loop.run(self.store, good, "", run_id=run_id)
        self.assertEqual(result["status"], "DONE")
        self.assertEqual(result["steps"], 3)
        self.assertIn("run.interrupted", audit_actions(self.store))
        # the resumed model sees the work already done instead of starting over
        self.assertIn("goals", good.seen[0][-1]["content"])
        self.assertEqual(self.store.db.execute("SELECT COUNT(*) c FROM goals").fetchone()["c"], 1)


if __name__ == "__main__":
    unittest.main()
