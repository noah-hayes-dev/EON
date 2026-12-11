# The agent core loop: what was ported, and what was not

The agent half of EON is `eon/agent/`. It is small on purpose. This note says what it is,
where it came from, and what it deliberately leaves out, so the page and the code cannot
drift apart.

## The shape

One run is one goal:

```
goal (one sentence)
  -> system prompt + tool schema + goal        (loop.py)
  -> model call                                (model.py, one HTTP POST)
  -> tool calls the model asked for            (tools.py)
  -> tool results appended to the conversation
  -> repeat, until the model calls `report` or the step cap is reached
  -> Did / Found / Needs you
```

Four things make it a loop rather than a chat window:

1. **Tools are the only way to act.** The model cannot run a shell command, open a file,
   or reach a network the ledger does not already reach. `tools.py` is the whole list, and
   a tool name that is not in it comes back to the model as an error.
2. **A run has a state file.** The conversation is written to `runs/<run_id>.json` after
   every step, so a closed laptop or a killed process leaves a run that can be continued.
   A run found `RUNNING` by a later process is marked `INTERRUPTED` in the audit log and
   `--resume` continues from its last tool result instead of starting over.
3. **Every step is audited.** `run.start`, each `model.reply` (with token counts), each
   `tool.call` (with its arguments and whether it succeeded), and `run.finish` go into the
   ledger's hash-chained audit log. The report and the tool calls are both kept, so "did
   it actually check anything" is answerable afterwards by `eon audit-verify` and by
   reading the run file.
4. **Finishing is a tool call, not a vibe.** The run ends when the model calls `report`
   with three fields. If it stops talking without calling `report`, the run is labelled
   `DONE_WITHOUT_REPORT` and the report says the model never gave one; if it keeps calling
   tools, the run is labelled `STEP_CAP`. Neither is dressed up as success.

## Where it came from

The TypeScript fork on branch `build-snapshot-2026-12-08` (upstream plus the eon-core patch
series) runs the same shape at a much larger scale: a turn runner that admits a turn,
assembles session context, calls a provider, dispatches tool calls through a permission
layer, streams progress, persists session state and reconciles it on restart. That code is
not in this repository and is not compiled here.

What was ported is the loop's skeleton, in standard-library Python:

| in the fork | here |
| --- | --- |
| turn admission and session state | `loop.run`, one goal, one state file per run |
| provider call and reply parsing | `model.OpenAICompatibleModel`, one OpenAI-compatible shape |
| tool dispatch and error handling | `tools.Toolbox.call`, errors handed back to the model |
| session persistence and restart | `runs/<run_id>.json`, `INTERRUPTED`, `--resume` |
| cost and usage accounting | `Usage` summed per run, priced from `prices.json` |

What was not ported, and is named as PLANNED in `eon/agent/capabilities.py`: chat channels,
a shell tool, an approval queue, sub-agents, self-improvement, and any fallback between
providers. The fork has all of those; this does not, and the page says so.

## The tests

The property is the ledger's: `python3 -m unittest discover -s tests -t .` finishes in about
eight seconds with no network and no key. The agent's tests get that by replacing the two
things that would otherwise leave the machine:

- **the model**, with `tests.helpers.ScriptedModel`, which replays prepared turns and can be
  told to raise instead of replying (that is how a dead process and a failing provider are
  both simulated);
- **the fetch**, with the ledger's existing `FakeFetcher`.

The one test that touches a socket opens a listener on the loopback address and never
answers it, to prove that a route which does not reply becomes a timeout message rather than
a traceback. Nothing leaves the machine.

`tools/agent_red_green.py` is the check on the checks: it breaks each behaviour on purpose in
a copy of the tree and requires the named test to fail. Ten behaviours, ten breaks, ten red
tests; the recorded run is `design/evidence/agent_tests_red_green.txt`.

## Cost

`prices.json` holds published list prices with the URL and the date they were read. A run
prints the tokens the provider reported and the cost at those prices. A model that is not in
the file is reported as `price unknown` rather than priced at zero, because zero would be a
claim EON cannot support. If a provider reports no usage, the run's cost is a lower bound,
not a bill.
