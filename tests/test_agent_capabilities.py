"""The agent capability list has to keep the same promise as the ledger's: a named test or nothing."""
import importlib
import unittest

from eon.agent.capabilities import AGENT_CAPABILITIES, AGENT_CAVEATS


class TestAgentCapabilities(unittest.TestCase):
    def test_every_implemented_capability_has_existing_tests(self):
        for name, status, tests in AGENT_CAPABILITIES:
            if status == "IMPLEMENTED":
                self.assertTrue(tests, f"{name}: IMPLEMENTED needs at least one test")
                for t in tests:
                    mod, cls, meth = t.rsplit(".", 2)
                    klass = getattr(importlib.import_module(mod), cls)
                    self.assertTrue(hasattr(klass, meth), f"{name}: test {t} does not exist")

    def test_planned_capabilities_have_no_tests_claimed(self):
        for name, status, tests in AGENT_CAPABILITIES:
            if status == "PLANNED":
                self.assertEqual(tests, [], name)

    def test_every_implemented_capability_carries_its_limit(self):
        for name, status, _ in AGENT_CAPABILITIES:
            if status == "IMPLEMENTED":
                self.assertIn(name, AGENT_CAVEATS, f"{name}: no caveat written next to it")

    def test_the_unbuilt_half_is_named_as_planned(self):
        planned = [n for n, s, _ in AGENT_CAPABILITIES if s == "PLANNED"]
        self.assertTrue(any("chat channels" in n for n in planned))


if __name__ == "__main__":
    unittest.main()
