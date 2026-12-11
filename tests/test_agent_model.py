"""The model adapter: the request it builds, the reply it accepts, and what it says when it cannot."""
import io
import json
import unittest
import urllib.error

from eon.agent import model as m


def reply(content=None, tool_calls=None, usage=None, model="m1"):
    message = {}
    if content is not None:
        message["content"] = content
    if tool_calls is not None:
        message["tool_calls"] = tool_calls
    body = {"model": model, "choices": [{"message": message}]}
    if usage is not None:
        body["usage"] = usage
    return json.dumps(body)


class TestPayload(unittest.TestCase):
    def test_payload_carries_model_messages_and_tool_schema(self):
        tools = [{"name": "tick", "description": "run one check", "parameters": {"type": "object", "properties": {}}}]
        body = m.build_payload("gpt-6.2-sol", [{"role": "user", "content": "hi"}], tools)
        self.assertEqual(body["model"], "gpt-6.2-sol")
        self.assertEqual(body["messages"], [{"role": "user", "content": "hi"}])
        self.assertEqual(body["tools"], [{"type": "function", "function": tools[0]}])
        self.assertEqual(body["tool_choice"], "auto")

    def test_no_tools_means_no_tools_key(self):
        body = m.build_payload("m1", [{"role": "user", "content": "hi"}], [])
        self.assertNotIn("tools", body)
        self.assertNotIn("tool_choice", body)


class TestClient(unittest.TestCase):
    def _client(self, seen):
        def transport(url, headers, payload, timeout):
            seen.update(url=url, headers=headers, payload=payload, timeout=timeout)
            return reply("done")

        return m.OpenAICompatibleModel("m1", "sk-test-key", base_url="https://example.test/v1/", transport=transport)

    def test_request_goes_to_chat_completions_with_the_key_in_a_header_only(self):
        seen = {}
        self._client(seen).complete([{"role": "user", "content": "hi"}])
        self.assertEqual(seen["url"], "https://example.test/v1/chat/completions")
        self.assertEqual(seen["headers"]["Authorization"], "Bearer sk-test-key")
        self.assertNotIn("sk-test-key", json.dumps(seen["payload"]))

    def test_a_client_without_a_key_is_refused_before_anything_is_sent(self):
        with self.assertRaises(m.ModelError) as e:
            m.OpenAICompatibleModel("m1", "")
        self.assertIn("bring your own key", str(e.exception))

    def test_a_client_without_a_model_is_refused(self):
        with self.assertRaises(m.ModelError):
            m.OpenAICompatibleModel("", "sk-test-key")


class TestReply(unittest.TestCase):
    def test_reply_gives_text_tool_calls_and_usage(self):
        raw = reply("thinking", [{"id": "c1", "type": "function",
                                  "function": {"name": "tick", "arguments": "{\"goal_id\": \"goal_1\"}"}}],
                    usage={"prompt_tokens": 120, "completion_tokens": 30})
        t = m.parse_reply(raw, "m1")
        self.assertEqual(t.text, "thinking")
        self.assertEqual(t.tool_calls[0].name, "tick")
        self.assertEqual(t.tool_calls[0].arguments, {"goal_id": "goal_1"})
        self.assertEqual((t.usage.input_tokens, t.usage.output_tokens), (120, 30))

    def test_a_reply_with_no_choices_is_a_model_error(self):
        with self.assertRaises(m.ModelError) as e:
            m.parse_reply('{"error": {"message": "model not found"}}')
        self.assertIn("model not found", str(e.exception))

    def test_an_error_body_is_a_model_error_carrying_the_providers_words(self):
        with self.assertRaises(m.ModelError) as e:
            m.parse_reply('{"error": {"message": "invalid api key"}}')
        self.assertIn("invalid api key", str(e.exception))

    def test_tool_arguments_that_are_not_json_are_a_model_error(self):
        raw = reply(None, [{"id": "c1", "function": {"name": "tick", "arguments": "{not json"}}])
        with self.assertRaises(m.ModelError) as e:
            m.parse_reply(raw)
        self.assertIn("not JSON", str(e.exception))

    def test_a_tool_call_without_a_name_is_a_model_error(self):
        raw = reply(None, [{"id": "c1", "function": {"arguments": "{}"}}])
        with self.assertRaises(m.ModelError):
            m.parse_reply(raw)

    def test_a_reply_that_is_not_json_is_a_model_error(self):
        with self.assertRaises(m.ModelError):
            m.parse_reply("<html>502 Bad Gateway</html>")

    def test_an_empty_content_field_is_an_empty_string_not_a_crash(self):
        t = m.parse_reply(reply(None, None))
        self.assertEqual(t.text, "")
        self.assertEqual(t.tool_calls, [])


class TestTransport(unittest.TestCase):
    def test_http_error_carries_the_status_and_the_providers_words(self):
        body = io.BytesIO(b'{"error": {"message": "incorrect api key"}}')
        err = urllib.error.HTTPError("https://example.test", 401, "Unauthorized", {}, body)
        text = m.http_error_text(err)
        self.assertIn("HTTP 401", text)
        self.assertIn("incorrect api key", text)

    def test_a_provider_error_is_one_line_with_its_message_and_no_json(self):
        body = io.BytesIO(b'{"error": {"message": "Incorrect API key provided: sk-x.", "type": "invalid_request_error"}, "status": 401}')
        err = urllib.error.HTTPError("https://example.test", 401, "Unauthorized", {}, body)
        text = m.http_error_text(err)
        self.assertIn("HTTP 401", text)
        self.assertIn("Incorrect API key provided: sk-x.", text)
        self.assertNotIn("{", text)
        self.assertNotIn("\n", text)
        self.assertLess(len(text), 200)

    def test_http_error_with_an_unreadable_body_still_reports_the_status(self):
        body = io.BytesIO(b"")
        err = urllib.error.HTTPError("https://example.test", 503, "Service Unavailable", {}, body)
        text = m.http_error_text(err)
        self.assertIn("HTTP 503", text)
        self.assertIn("Service Unavailable", text)

    def test_unreachable_host_is_a_model_error(self):
        with self.assertRaises(m.ModelError):
            m.http_post("http://127.0.0.1:9/never", {}, {"x": 1}, 0.5)

    def test_a_route_that_never_answers_is_a_model_error(self):
        """A socket on loopback that accepts the connection and never replies: no traffic leaves the machine."""
        import socket
        server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        server.bind(("127.0.0.1", 0))
        server.listen(1)
        self.addCleanup(server.close)
        port = server.getsockname()[1]
        with self.assertRaises(m.ModelError) as e:
            m.http_post(f"http://127.0.0.1:{port}/chat/completions", {}, {"x": 1}, 0.2)
        self.assertIn("did not answer", str(e.exception))


class TestCost(unittest.TestCase):
    def setUp(self):
        self.prices = {"models": {"priced": {"input_per_mtok": 2.0, "output_per_mtok": 10.0}}}

    def test_cost_from_tokens(self):
        usage = m.Usage(1_000_000, 100_000)
        self.assertAlmostEqual(m.estimate_cost(usage, self.prices, "priced"), 2.0 + 1.0)

    def test_unpriced_model_is_unknown_not_zero(self):
        self.assertIsNone(m.estimate_cost(m.Usage(10, 10), self.prices, "not-listed"))
        self.assertIn("price unknown", m.describe_cost(m.Usage(10, 10), self.prices, "not-listed"))

    def test_zero_usage_says_nothing_was_billed_rather_than_zero_dollars(self):
        text = m.describe_cost(m.Usage(0, 0), self.prices, "priced")
        self.assertIn("nothing was billed", text)
        self.assertNotIn("$0.00", text)

    def test_describe_cost_gives_tokens_and_dollars(self):
        text = m.describe_cost(m.Usage(2000, 500), self.prices, "priced")
        self.assertIn("2000 in", text)
        self.assertIn("$0.0090", text)

    def test_the_shipped_price_table_says_where_it_came_from_and_when(self):
        prices = m.load_prices()
        self.assertTrue(prices.get("source", "").startswith("https://"))
        self.assertRegex(prices.get("checked", ""), r"^\d{4}-\d{2}-\d{2}$")
        self.assertTrue(prices.get("models"))
        for name, p in prices["models"].items():
            self.assertGreater(p["input_per_mtok"], 0, name)
            self.assertGreater(p["output_per_mtok"], 0, name)


if __name__ == "__main__":
    unittest.main()
