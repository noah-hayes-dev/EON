"""The tool layer: what the agent can actually do, and what happens when a tool refuses."""
import json
import unittest

from eon.agent.tools import Toolbox
from tests.helpers import FakeFetcher, StateCase, hn_payload


class TestToolbox(StateCase):
    def test_every_tool_has_a_schema_the_model_can_read(self):
        box = Toolbox(self.store)
        schema = box.schema()
        self.assertTrue(schema)
        for tool in schema:
            self.assertTrue(tool["name"])
            self.assertTrue(tool["description"])
            self.assertEqual(tool["parameters"]["type"], "object")
            self.assertIn("properties", tool["parameters"])

    def test_every_tool_the_prompt_names_exists(self):
        names = {t["name"] for t in Toolbox(self.store).schema()}
        self.assertEqual(names, {"add_goal", "tick", "last_report", "list_goals", "remember", "recall", "report"})

    def test_add_goal_creates_a_real_ledger_goal(self):
        box = Toolbox(self.store)
        result = box.call("add_goal", {"text": "watch AI posts", "source": "hn", "arg": "ai agents", "every": "hourly"})
        self.assertIn("goal_id", result)
        row = self.store.db.execute("SELECT * FROM goals WHERE id=?", (result["goal_id"],)).fetchone()
        self.assertEqual(row["source_type"], "hn")
        self.assertEqual(row["every_seconds"], 3600)

    def test_tick_runs_a_real_check_and_returns_the_three_lines(self):
        fetcher = FakeFetcher(hn_payload(("1", "First post"), ("2", "Second post")))
        box = Toolbox(self.store, fetcher)
        gid = box.call("add_goal", {"text": "watch AI posts", "source": "hn", "arg": "ai agents"})["goal_id"]
        result = box.call("tick", {"goal_id": gid})
        self.assertIn("read 2 items", result["did"])
        self.assertIn("First post", result["found"])
        self.assertEqual(result["needs"], "Nothing.")

    def test_unknown_tool_is_an_error_not_a_crash(self):
        result = Toolbox(self.store).call("delete_everything", {})
        self.assertIn("no tool named", result["error"])
        self.assertIn("tick", result["tools"])

    def test_ledger_refusal_becomes_an_error_result(self):
        box = Toolbox(self.store)
        self.assertIn("error", box.call("add_goal", {"text": "x", "source": "ftp", "arg": "y"}))
        self.assertIn("error", box.call("tick", {"goal_id": "goal_does_not_exist"}))
        self.assertIn("error", box.call("add_goal", {"text": "", "source": "hn", "arg": "y"}))

    def test_arguments_that_are_not_an_object_are_an_error_result(self):
        self.assertIn("error", Toolbox(self.store).call("tick", "goal_1"))

    def test_remember_and_recall_survive_a_restart(self):
        Toolbox(self.store).call("remember", {"note": "the HN query 'ai agents' is noisy"})
        self.store.close()
        from eon.store import Store
        self.store = Store(self.dir)
        notes = Toolbox(self.store).call("recall", {})["notes"]
        self.assertIn("noisy", notes)

    def test_recall_on_an_empty_memory_says_so(self):
        result = Toolbox(self.store).call("recall", {})
        self.assertEqual(result["notes"], "")
        self.assertIn("empty", result["note"])

    def test_report_finishes_the_run_and_refuses_an_empty_did(self):
        box = Toolbox(self.store)
        self.assertIn("error", box.call("report", {"did": "", "found": "x", "needs": "y"}))
        self.assertIsNone(box.finished)
        box.call("report", {"did": "checked HN", "found": "3 new", "needs": "Nothing."})
        self.assertEqual(box.finished["did"], "checked HN")

    def test_report_fills_in_the_empty_halves_rather_than_leaving_them_blank(self):
        box = Toolbox(self.store)
        box.call("report", {"did": "checked HN", "found": "", "needs": ""})
        self.assertEqual(box.finished["found"], "Nothing.")
        self.assertEqual(box.finished["needs"], "Nothing.")

    def test_last_report_reads_what_tick_wrote(self):
        fetcher = FakeFetcher(hn_payload(("1", "First post")))
        box = Toolbox(self.store, fetcher)
        gid = box.call("add_goal", {"text": "watch AI posts", "source": "hn", "arg": "ai agents"})["goal_id"]
        self.assertIsNone(box.call("last_report", {"goal_id": gid})["report"])
        box.call("tick", {"goal_id": gid})
        self.assertIn("First post", box.call("last_report", {"goal_id": gid})["report"]["found"])

    def test_a_tick_on_a_cancelled_goal_says_so_instead_of_running(self):
        from eon import goals
        box = Toolbox(self.store, FakeFetcher(hn_payload(("1", "First post"))))
        gid = box.call("add_goal", {"text": "watch AI posts", "source": "hn", "arg": "ai agents"})["goal_id"]
        goals.cancel_goal(self.store, gid)
        result = box.call("tick", {"goal_id": gid})
        self.assertIn("ABANDONED", result["error"])


if __name__ == "__main__":
    unittest.main()
