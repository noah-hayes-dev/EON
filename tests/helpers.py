import json
import shutil
import tempfile
import unittest

from eon.store import Store


class StateCase(unittest.TestCase):
    """Every test gets its own state directory, so tests never collide."""

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="eon-test-")
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        self.store = Store(self.dir)
        self.addCleanup(self.store.close)


def hn_payload(*items):
    return json.dumps({"hits": [{"objectID": i, "title": t} for i, t in items]}).encode()


class FakeFetcher:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.urls = []

    def __call__(self, url, timeout=15):
        self.urls.append(url)
        r = self.responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


class ScriptedModel:
    """A model that replays prepared turns: no network, no key, and a failure is a value.

    A turn in the script is a model.Turn, or an Exception to raise in its place. Asking for
    more turns than the script has raises AssertionError, which is how a test simulates a
    process that died mid-run.
    """

    def __init__(self, *turns, model="scripted-1"):
        self.turns = list(turns)
        self.model = model
        self.seen = []
        self.tools_seen = []

    def complete(self, messages, tools=None):
        self.seen.append([dict(m) for m in messages])
        self.tools_seen.append(list(tools or []))
        if not self.turns:
            raise AssertionError("the loop asked for more turns than the script has")
        t = self.turns.pop(0)
        if isinstance(t, Exception):
            raise t
        return t


def turn(text="", tools=(), usage=(0, 0), model="scripted-1"):
    """One scripted model reply. tools is a list of (name, arguments) pairs."""
    from eon.agent import model as model_mod
    calls = [model_mod.ToolCall(id=f"call_{i}", name=name, arguments=args)
             for i, (name, args) in enumerate(tools)]
    return model_mod.Turn(text=text, tool_calls=calls, usage=model_mod.Usage(*usage), model=model)
