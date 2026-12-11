"""What the agent half can do, with the test behind each line.

Same rule as the ledger's list in `eon/capabilities.py`: IMPLEMENTED needs a named test that
exists, and `tests/test_agent_capabilities.py` checks that every named test is really there.
Kept separate from the ledger's list because the browser demo prints that one, and the demo
is the ledger only.
"""

AGENT_CAPABILITIES = [
    ("agent loop: model call, tool call, tool result, repeat, until a report or the step cap", "IMPLEMENTED",
     ["tests.test_agent_loop.TestLoop.test_run_adds_a_goal_ticks_it_and_reports",
      "tests.test_agent_loop.TestLoop.test_step_cap_stops_a_loop_that_never_reports"]),
    ("bring your own key: one OpenAI-compatible endpoint; no key is a clear refusal and no request at all", "IMPLEMENTED",
     ["tests.test_agent_cli.TestAgentCli.test_no_key_refuses_before_any_request",
      "tests.test_agent_cli.TestAgentCli.test_no_model_named_is_refused"]),
    ("tools: add a goal, run one check, read the last report, list goals, remember and recall a note; no shell, no network beyond the ledger's sources", "IMPLEMENTED",
     ["tests.test_agent_tools.TestToolbox.test_every_tool_has_a_schema_the_model_can_read",
      "tests.test_agent_tools.TestToolbox.test_tick_runs_a_real_check_and_returns_the_three_lines",
      "tests.test_agent_tools.TestToolbox.test_unknown_tool_is_an_error_not_a_crash",
      "tests.test_agent_tools.TestToolbox.test_remember_and_recall_survive_a_restart"]),
    ("a tool error is handed back to the model instead of ending the run", "IMPLEMENTED",
     ["tests.test_agent_tools.TestToolbox.test_ledger_refusal_becomes_an_error_result",
      "tests.test_agent_loop.TestLoop.test_tool_error_is_fed_back_and_the_run_continues"]),
    ("every model call and every tool call is in the hash-chained audit log", "IMPLEMENTED",
     ["tests.test_agent_loop.TestLoop.test_every_step_is_in_the_audit_chain"]),
    ("cost per run from the tokens the provider reported and a price table you can edit; an unpriced model is reported as unknown", "IMPLEMENTED",
     ["tests.test_agent_model.TestCost.test_cost_from_tokens",
      "tests.test_agent_model.TestCost.test_unpriced_model_is_unknown_not_zero",
      "tests.test_agent_loop.TestLoop.test_run_reports_tokens_and_cost"]),
    ("a run cut off mid-way is marked INTERRUPTED and resumes from its last tool result", "IMPLEMENTED",
     ["tests.test_agent_loop.TestResume.test_interrupted_run_is_marked_and_resumes"]),
    ("a model route that fails is reported with the provider's words, not a traceback", "IMPLEMENTED",
     ["tests.test_agent_model.TestTransport.test_http_error_carries_the_status_and_the_providers_words",
      "tests.test_agent_model.TestTransport.test_unreachable_host_is_a_model_error",
      "tests.test_agent_loop.TestLoop.test_model_failure_is_recorded_and_resumable"]),
    ("chat channels, shell tool, approval queue, self-improvement", "PLANNED", []),
]

AGENT_CAVEATS = {
    "bring your own key: one OpenAI-compatible endpoint; no key is a clear refusal and no request at all":
        "one request shape only (OpenAI-compatible chat completions): a provider with a different API needs a different adapter, "
        "and there is no fallback route when a key runs out of credit, so a dead key stops the run instead of switching",
    "agent loop: model call, tool call, tool result, repeat, until a report or the step cap":
        "the suite drives the loop with a scripted model, so it proves the loop and not the judgement of a real model; "
        "no run against a live provider is recorded in this repository",
    "tools: add a goal, run one check, read the last report, list goals, remember and recall a note; no shell, no network beyond the ledger's sources":
        "the checks go through a fake fetcher in the tests; the ledger's own live fetch path is unchanged from eon-ledger",
    "a tool error is handed back to the model instead of ending the run":
        "it hands back the ledger's own refusal text; a tool that succeeded but whose effect the model then describes wrongly is not caught here",
    "every model call and every tool call is in the hash-chained audit log":
        "the chain proves a recorded row was not edited afterwards; it does not prove the model told the truth, which is why the report and the tool calls are both kept",
    "cost per run from the tokens the provider reported and a price table you can edit; an unpriced model is reported as unknown":
        "the prices in eon/agent/prices.json are published list prices read on 2026-12-11 and are not fetched or refreshed automatically; "
        "a provider that reports no usage makes the run cost nothing in EON's arithmetic, which is a lower bound, not a bill",
    "a run cut off mid-way is marked INTERRUPTED and resumes from its last tool result":
        "resuming repeats nothing already recorded, but a tool that had an effect outside the ledger before the cut is not undone",
    "a model route that fails is reported with the provider's words, not a traceback":
        "covers HTTP errors, unreachable hosts and replies that are not usable JSON; a reply that is valid JSON but wrong about the world is not detected",
}
