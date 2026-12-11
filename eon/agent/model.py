"""One model call: an OpenAI-compatible chat-completions request, standard library only.

This module knows nothing about goals. It turns messages and a tool schema into one HTTP
POST, and the reply into text, tool calls and token counts. Anything that goes wrong on
the way becomes a ModelError carrying the provider's own words, so the loop can record
what happened instead of showing a traceback.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from dataclasses import dataclass, field

from .. import core

DEFAULT_BASE_URL = "https://api.openai.com/v1"
DEFAULT_TIMEOUT_SECONDS = 120
PRICES_PATH = os.path.join(os.path.dirname(__file__), "prices.json")


class ModelError(core.EonError):
    """The model route failed in a way the user can act on."""


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0

    def plus(self, other: "Usage") -> "Usage":
        return Usage(self.input_tokens + other.input_tokens, self.output_tokens + other.output_tokens)

    def as_dict(self) -> dict:
        return {"input_tokens": self.input_tokens, "output_tokens": self.output_tokens}


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict
    arguments_raw: str = ""

    def as_dict(self) -> dict:
        return {"id": self.id, "name": self.name, "arguments": self.arguments}


@dataclass
class Turn:
    text: str
    tool_calls: list = field(default_factory=list)
    usage: Usage = field(default_factory=Usage)
    model: str = ""

    def as_message(self) -> dict:
        """The assistant message to append to the conversation, in the provider's own shape."""
        msg = {"role": "assistant", "content": self.text}
        if self.tool_calls:
            msg["tool_calls"] = [
                {"id": c.id, "type": "function",
                 "function": {"name": c.name, "arguments": json.dumps(c.arguments, sort_keys=True)}}
                for c in self.tool_calls
            ]
        return msg


def build_payload(model: str, messages: list, tools: list, temperature: float = 0.2) -> dict:
    """The request body. Pure, so a test can read it without a network."""
    body = {"model": model, "messages": messages, "temperature": temperature}
    if tools:
        body["tools"] = [{"type": "function", "function": t} for t in tools]
        body["tool_choice"] = "auto"
    return body


def parse_reply(raw, model: str = "") -> Turn:
    """The reply body as a Turn. Pure. Raises ModelError when the reply cannot be used."""
    if isinstance(raw, (bytes, bytearray)):
        raw = raw.decode("utf-8", "replace")
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except ValueError:
            raise ModelError(f"the model route returned something that is not JSON: {raw[:200]!r}") from None
    else:
        data = raw
    if not isinstance(data, dict):
        raise ModelError(f"the model route returned {type(data).__name__}, not a JSON object")
    error = data.get("error")
    if isinstance(error, dict):
        message = error.get("message") or json.dumps(error, sort_keys=True)[:300]
        raise ModelError(f"the model route refused the call: {message}")
    choices = data.get("choices")
    if not choices:
        raise ModelError("the model route returned no choices, so there is nothing to act on")
    message = (choices[0] or {}).get("message") or {}
    text = message.get("content") or ""
    if not isinstance(text, str):
        text = json.dumps(text)
    calls = []
    for i, c in enumerate(message.get("tool_calls") or []):
        fn = (c or {}).get("function") or {}
        name = (fn.get("name") or "").strip()
        if not name:
            raise ModelError("a tool call came back with no tool name")
        raw_args = fn.get("arguments")
        if raw_args in (None, ""):
            args = {}
        elif isinstance(raw_args, str):
            try:
                args = json.loads(raw_args)
            except ValueError:
                raise ModelError(f"tool call {name!r} came with arguments that are not JSON: {raw_args[:200]!r}") from None
        else:
            args = raw_args
        if not isinstance(args, dict):
            raise ModelError(f"tool call {name!r} came with {type(args).__name__} arguments, not an object")
        calls.append(ToolCall(id=(c or {}).get("id") or f"call_{i}", name=name, arguments=args,
                              arguments_raw=raw_args if isinstance(raw_args, str) else json.dumps(raw_args)))
    u = data.get("usage") or {}
    usage = Usage(int(u.get("prompt_tokens") or 0), int(u.get("completion_tokens") or 0))
    return Turn(text=text.strip(), tool_calls=calls, usage=usage, model=data.get("model") or model)


def http_error_text(error: urllib.error.HTTPError) -> str:
    """One line: the status, then the provider's own message if the body carries one.

    The body is never printed whole. A provider's error payload is a JSON document with
    fields nobody needs in a terminal, and printing it twice (once in the report, once as an
    error) buries the one sentence that says what to fix.
    """
    raw = ""
    try:
        raw = error.read().decode("utf-8", "replace")
    except Exception:  # the body is a courtesy; the status is the fact
        raw = ""
    message = ""
    try:
        body = json.loads(raw)
    except ValueError:
        body = None
    if isinstance(body, dict):
        inner = body.get("error")
        if isinstance(inner, dict):
            message = inner.get("message") or ""
        elif isinstance(inner, str):
            message = inner
        message = message or body.get("message") or ""
    if not message:
        message = raw
    message = " ".join(message.split())[:300]
    return f"the model route answered HTTP {error.code}: {message or error.reason}"


def http_post(url: str, headers: dict, payload: dict, timeout: float):
    """POST JSON, return the raw body. The only place in EON that talks to a model route."""
    request = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.read()
    except urllib.error.HTTPError as e:
        raise ModelError(http_error_text(e)) from None
    except urllib.error.URLError as e:
        raise ModelError(f"could not reach the model route at {url}: {e.reason}") from None
    except TimeoutError:
        raise ModelError(f"the model route did not answer within {timeout:g}s") from None


class OpenAICompatibleModel:
    """One endpoint, one key, one model name. Works with anything that speaks the same shape."""

    def __init__(self, model: str, api_key: str, base_url: str = DEFAULT_BASE_URL,
                 timeout: float = DEFAULT_TIMEOUT_SECONDS, transport=None):
        if not model:
            raise ModelError("no model named")
        if not api_key:
            raise ModelError("no key: bring your own key, EON_MODEL_API_KEY")
        self.model = model
        self.api_key = api_key
        self.base_url = (base_url or DEFAULT_BASE_URL).rstrip("/")
        self.timeout = timeout
        self._post = transport or http_post

    @property
    def url(self) -> str:
        return f"{self.base_url}/chat/completions"

    def complete(self, messages: list, tools: list = None) -> Turn:
        payload = build_payload(self.model, messages, tools or [])
        headers = {"Content-Type": "application/json", "User-Agent": "eon-agent",
                   "Authorization": f"Bearer {self.api_key}"}
        return parse_reply(self._post(self.url, headers, payload, self.timeout), self.model)


def load_prices(path: str = None) -> dict:
    with open(path or PRICES_PATH, encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data.get("models"), dict):
        raise core.EonError(f"{path or PRICES_PATH} has no 'models' table")
    return data


def estimate_cost(usage: Usage, prices: dict, model: str):
    """Dollars for this usage at the published price, or None when the model is not priced.

    None is the honest answer for an unpriced model: EON does not know what it costs and
    will not invent a number.
    """
    price = (prices.get("models") or {}).get(model)
    if not price:
        return None
    per_in = float(price.get("input_per_mtok") or 0.0)
    per_out = float(price.get("output_per_mtok") or 0.0)
    return usage.input_tokens / 1_000_000 * per_in + usage.output_tokens / 1_000_000 * per_out


def describe_cost(usage: Usage, prices: dict, model: str) -> str:
    cost = estimate_cost(usage, prices, model)
    tokens = f"{usage.input_tokens} in, {usage.output_tokens} out"
    if usage.input_tokens == 0 and usage.output_tokens == 0:
        # a zero here means "no charge", not "free at this price": say which
        return f"{tokens}; nothing was billed (no model call completed)"
    if cost is None:
        return f"{tokens}; price unknown for {model or 'this model'} (add it to eon/agent/prices.json)"
    if cost == 0:
        return f"{tokens}; $0.00 at the prices in eon/agent/prices.json"
    return f"{tokens}; ${cost:.4f} at the prices in eon/agent/prices.json"
