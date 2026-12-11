"""`eon agent` from the command line: the refusal without a key, and a whole run through the real HTTP path."""
import contextlib
import io
import json
import os
import unittest
from unittest import mock

from eon.agent import model as model_mod
from eon.cli import main
from tests.helpers import FakeFetcher, StateCase, hn_payload


def scripted_post(*bodies):
    """Stands in for the one function in EON that talks to a model route."""
    queue = list(bodies)
    sent = []

    def post(url, headers, payload, timeout):
        sent.append({"url": url, "headers": headers, "payload": payload})
        if not queue:
            raise AssertionError("more requests than the script has replies")
        item = queue.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    post.sent = sent
    return post


def body(content=None, tool_calls=None, usage=None):
    message = {}
    if content is not None:
        message["content"] = content
    if tool_calls is not None:
        message["tool_calls"] = tool_calls
    out = {"choices": [{"message": message}]}
    if usage:
        out["usage"] = usage
    return json.dumps(out)


class TestAgentCli(StateCase):
    def run_cli(self, *argv, fetcher=None):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = main(["--state", self.dir, *argv], fetcher=fetcher or FakeFetcher())
        return code, out.getvalue(), err.getvalue()

    def test_no_key_refuses_before_any_request(self):
        post = scripted_post()
        os.environ.pop("EON_MODEL", None)
        with mock.patch.dict(os.environ, {"EON_MODEL_API_KEY": ""}), mock.patch.object(model_mod, "http_post", post):
            code, out, err = self.run_cli("agent", "watch Hacker News for AI posts")
        self.assertEqual(code, 2)
        self.assertIn("bring your own key", err)
        self.assertIn("EON_MODEL_API_KEY", err)
        self.assertIn("needs no key", err)
        self.assertEqual(post.sent, [])
        self.assertEqual(out, "")

    def test_no_model_named_is_refused(self):
        post = scripted_post()
        os.environ.pop("EON_MODEL", None)
        with mock.patch.dict(os.environ, {"EON_MODEL_API_KEY": "sk-test"}), mock.patch.object(model_mod, "http_post", post):
            code, _, err = self.run_cli("agent", "watch Hacker News for AI posts")
        self.assertEqual(code, 2)
        self.assertIn("--model", err)
        self.assertEqual(post.sent, [])

    def test_no_arguments_explains_itself(self):
        code, _, err = self.run_cli("agent")
        self.assertEqual(code, 2)
        self.assertIn("one sentence", err)

    def test_prices_prints_the_source_the_date_and_the_models(self):
        code, out, _ = self.run_cli("agent", "--prices")
        self.assertEqual(code, 0)
        self.assertIn("https://platform.openai.com/docs/pricing", out)
        self.assertIn("2026-12-11", out)
        self.assertIn("gpt-6.2-sol", out)

    def test_capabilities_lists_the_loop_and_the_planned_half(self):
        code, out, _ = self.run_cli("agent", "--capabilities")
        self.assertEqual(code, 0)
        self.assertIn("agent loop", out)
        self.assertIn("PLANNED", out)

    def test_a_whole_run_through_the_real_request_path(self):
        post = scripted_post(
            body(tool_calls=[{"id": "c1", "type": "function",
                              "function": {"name": "list_goals", "arguments": "{}"}}],
                 usage={"prompt_tokens": 900, "completion_tokens": 40}),
            body(tool_calls=[{"id": "c2", "type": "function",
                              "function": {"name": "report", "arguments": json.dumps(
                                  {"did": "Listed the goals in the ledger.", "found": "There are none.",
                                   "needs": "Nothing."})}}],
                 usage={"prompt_tokens": 1100, "completion_tokens": 60}),
        )
        with mock.patch.dict(os.environ, {"EON_MODEL_API_KEY": "sk-test", "EON_MODEL": "gpt-6.2-sol"}), \
                mock.patch.object(model_mod, "http_post", post):
            code, out, err = self.run_cli("agent", "list my goals and report", fetcher=FakeFetcher())
        self.assertEqual(code, 0, err)
        self.assertIn("Did:       Listed the goals in the ledger.", out)
        self.assertIn("Found:     There are none.", out)
        self.assertIn("Needs you: Nothing.", out)
        self.assertIn("DONE", out)
        self.assertIn("$0.0050", out)  # 2000 in at $2/Mtok + 100 out at $10/Mtok
        request = post.sent[0]
        self.assertEqual(request["url"], "https://api.openai.com/v1/chat/completions")
        self.assertEqual(request["headers"]["Authorization"], "Bearer sk-test")
        self.assertEqual(request["payload"]["model"], "gpt-6.2-sol")
        self.assertNotIn("sk-test", json.dumps(request["payload"]))
        self.assertIn("report", {t["function"]["name"] for t in request["payload"]["tools"]})

    def test_json_output_carries_the_run_id_and_the_report(self):
        post = scripted_post(body(tool_calls=[{"id": "c1", "function": {
            "name": "report", "arguments": json.dumps({"did": "Nothing to do.", "found": "Nothing.", "needs": "Nothing."})}}]))
        with mock.patch.dict(os.environ, {"EON_MODEL_API_KEY": "sk-test", "EON_MODEL": "gpt-6.2-sol"}), \
                mock.patch.object(model_mod, "http_post", post):
            code, out, _ = self.run_cli("--json", "agent", "do nothing")
        self.assertEqual(code, 0)
        result = json.loads(out)
        self.assertTrue(result["run_id"].startswith("run_"))
        self.assertEqual(result["status"], "DONE")
        self.assertEqual(result["report"]["did"], "Nothing to do.")

    def test_list_and_show_find_the_run_afterwards(self):
        post = scripted_post(body(tool_calls=[{"id": "c1", "function": {
            "name": "report", "arguments": json.dumps({"did": "Checked nothing.", "found": "Nothing.", "needs": "Nothing."})}}]))
        with mock.patch.dict(os.environ, {"EON_MODEL_API_KEY": "sk-test", "EON_MODEL": "gpt-6.2-sol"}), \
                mock.patch.object(model_mod, "http_post", post):
            _, out, _ = self.run_cli("--json", "agent", "do nothing")
        run_id = json.loads(out)["run_id"]
        code, out, _ = self.run_cli("agent", "--list")
        self.assertEqual(code, 0)
        self.assertIn(run_id, out)
        code, out, _ = self.run_cli("agent", "--show", run_id)
        self.assertEqual(code, 0)
        self.assertIn("Checked nothing.", out)
        self.assertIn("do nothing", out)

    def test_a_failing_route_exits_non_zero_and_says_what_happened(self):
        post = scripted_post(model_mod.ModelError("the model route answered HTTP 401: incorrect api key"))
        with mock.patch.dict(os.environ, {"EON_MODEL_API_KEY": "sk-test", "EON_MODEL": "gpt-6.2-sol"}), \
                mock.patch.object(model_mod, "http_post", post):
            code, out, _ = self.run_cli("agent", "do nothing")
        self.assertEqual(code, 5)
        self.assertIn("FAILED", out)
        self.assertIn("HTTP 401", out)
        self.assertIn("--resume", out)

    def test_resume_continues_a_run_that_stopped(self):
        post = scripted_post(
            body(tool_calls=[{"id": "c1", "function": {"name": "list_goals", "arguments": "{}"}}]),
            model_mod.ModelError("the model route answered HTTP 500: upstream"),
        )
        with mock.patch.dict(os.environ, {"EON_MODEL_API_KEY": "sk-test", "EON_MODEL": "gpt-6.2-sol"}), \
                mock.patch.object(model_mod, "http_post", post):
            code, out, _ = self.run_cli("--json", "agent", "do nothing")
            self.assertEqual(code, 5)
            run_id = json.loads(out)["run_id"]

        post2 = scripted_post(body(tool_calls=[{"id": "c2", "function": {
            "name": "report", "arguments": json.dumps({"did": "Finished after the retry.", "found": "Nothing.", "needs": "Nothing."})}}]))
        with mock.patch.dict(os.environ, {"EON_MODEL_API_KEY": "sk-test", "EON_MODEL": "gpt-6.2-sol"}), \
                mock.patch.object(model_mod, "http_post", post2):
            code, out, _ = self.run_cli("agent", "--resume", run_id)
        self.assertEqual(code, 0)
        self.assertIn("Finished after the retry.", out)


if __name__ == "__main__":
    unittest.main()
