<p align="center">
  <img src="assets/eon-logo.svg" alt="EON: an amber ring with one bright node" width="128">
</p>

<h1 align="center">EON</h1>

<p align="center"><b>An agent that keeps checking on something for days, and tells you what it actually did.</b></p>

<p align="center"><a href="https://noah-hayes-dev.github.io/eon-ledger/"><b>Open the live demo</b></a> &nbsp;·&nbsp; <a href="#install">Install</a> &nbsp;·&nbsp; <a href="#bring-your-own-key">Bring your own key</a> &nbsp;·&nbsp; <a href="#what-it-costs">What it costs</a> &nbsp;·&nbsp; <a href="#what-is-not-finished">What is not finished</a></p>

You give EON a goal and a public source. It checks the source on a schedule, remembers what it saw last time, and reports in three lines: what it did, what it found, what it needs from you. State is a file on your own machine, so it picks up where it stopped after a restart.

<p align="center">
  <a href="https://noah-hayes-dev.github.io/eon-ledger/"><img src="assets/eon-demo.png" alt="The EON demo running a check against Hacker News and writing its report" width="720"></a>
  <br>
  <sub>The live demo: real Python in the browser, a real check against Hacker News, the report it wrote.</sub>
</p>

> **Status.** Two halves, one repo, and both run today. The **ledger** (`eon/`) needs no key: it watches Hacker News, a Wikipedia page's edit history or an RSS feed, and writes the three-line report. The **agent loop** (`eon/agent/`) needs a model: bring your own key, and it reads a goal in one sentence, uses the ledger as its tool, and reports what it actually did. Not here: chat channels, a shell tool, an approval queue, self-improvement. The TypeScript fork with the eon-core patches is not this code — it sits on branch `build-snapshot-2026-12-08`, a typecheck-only snapshot of the upstream project, no tests, no installer, no release.

## Five minutes

1. **[Open the live demo](https://noah-hayes-dev.github.io/eon-ledger/)** and run a check against Hacker News in the page. No install, no account, no key.
2. Install and run the ledger on your own machine: three commands, below. No key.
3. Give the agent a goal in one sentence: [bring your own key](#bring-your-own-key).
4. `python3 -m unittest discover -s tests -t .` runs **191 tests in about 8 seconds**. No network, no key.

That is the whole claim: a small thing that runs, and evidence you can re-run.

## Install

Three commands. Python 3.10 or newer, no packages, **no key, no account**. On an older Python the first command stops
with one line that says which version it found and how to get a newer one, instead of an import error.

```sh
git clone --depth 1 https://github.com/noah-hayes-dev/EON
cd EON
python3 -m eon goal add "New AI agent posts on Hacker News" --hn "ai agents" --every hourly && python3 -m eon tick
```

That adds a goal and runs one real check against Hacker News. Run the check again and it tells you what changed:

```sh
python3 -m eon tick
```

```
[goal_ad7218cf759c]
Did:       Checked hn 'ai agents': read 20 items.
Found:     Nothing new since the last check.
Needs you: Nothing.
```

From there:

- `python3 -m eon goal list` shows your goals.
- `python3 -m eon report GOAL_ID` prints the last report again.
- `python3 -m eon status` and `python3 -m eon evidence list` show what it did and the raw responses it kept.
- `python3 -m eon resume GOAL_ID` checks that the goal's folder still agrees with the ledger.
- `python3 -m eon capabilities` prints what the ledger can do, with the test behind each line.

Add `--json` before a command for machine-readable output. State lives in `~/.local/share/eon`, or `$EON_HOME`, or `--state DIR`. Put `python3 -m eon tick` in cron or a timer when you want it to keep checking on its own.

## Bring your own key

The agent half needs a model. **Bring your own key**: EON does not ship one, does not borrow one, and does not have a hosted service that would pay for one. Any OpenAI-compatible endpoint works — a provider's API, a free tier, or a model running on your own machine.

```sh
export EON_MODEL_API_KEY=...       # your key
export EON_MODEL=gpt-6.2-sol       # or pass --model; `python3 -m eon agent --prices` lists the models this repo has prices for
python3 -m eon agent "Check Hacker News for new posts about AI agents every hour and tell me what changed"
```

A run looks like this. It is the real output of the code in this repo, with the model route replaced by a local stub so the transcript can be checked without a key (the stub is in `design/evidence/agent_stub_run.txt`; the goal, the ledger write, the live Hacker News check and the report are all real):

```
[run_c9608bd32e3f]  DONE  model gpt-6.2-sol  steps 3/8
Did:       Added a goal for new AI-agent posts on Hacker News and ran the first check.
Found:     First look. 20 items recorded as the starting point. Latest: Instinct and Twin banned from WhatsApp; Show HN: ClosedNS Webcrawl; Running Self-Hosted AI Agents
Needs you: Nothing.
cost:      2340 in, 276 out; $0.0074 at the prices in eon/agent/prices.json
resume:    python3 -m eon agent --resume run_c9608bd32e3f
```

Without a key it says so and stops before sending anything:

```
This half needs a model key: bring your own key.
  export EON_MODEL_API_KEY=...        your key, from whichever provider you use
  export EON_MODEL=gpt-6.2-sol        or pass --model; `python3 -m eon agent --prices` lists the models this repo has prices for
Nothing was sent anywhere. The ledger half needs no key:
  python3 -m eon goal add "New AI agent posts on Hacker News" --hn "ai agents" --every hourly
  python3 -m eon tick
```

What the loop does, in order: it sends your goal and seven tool descriptions to the model; runs whatever tools the model asks for; sends the results back; repeats until the model calls `report` (or it hits the step cap of 8 model calls). The tools are `add_goal`, `tick`, `last_report`, `list_goals`, `remember`, `recall` and `report`. That is the agent's whole reach: the ledger, plus one memory file in the state directory. No shell, no files outside the state directory, no network beyond the ledger's own sources. Every model call and every tool call goes into the ledger's hash-chained audit log, so a report can be checked against what the tools actually returned. The conversation is saved after every step; a run cut off mid-way is marked `INTERRUPTED` and `--resume` continues from its last tool result.

## What it costs

**Model use is the only thing in this project that costs money.** The ledger, the tests, the demo, the install and the audit log are free, and EON has no hosted service and no paid tier. Pretending a model is free would be the one dishonest line on this page, so here are real numbers.

- The run above was three model calls: 2,340 input tokens and 276 output tokens. At the published list price of `gpt-6.2-sol` — **$2 per million input tokens, $10 per million output tokens**, read from [platform.openai.com/docs/pricing](https://platform.openai.com/docs/pricing) on 11 December 2026 — that is **$0.0074**, under a cent.
- A harder goal that uses the full eight steps at a few thousand tokens a call lands around 20,000 input and 2,000 output: **about $0.06** at those prices.
- A free route costs nothing within its limits: Groq's free tier, OpenRouter's free models, or a model on your own machine. Point `--base-url` at it and put its numbers (or zero) in `eon/agent/prices.json`.
- Every run prints its own tokens and cost, computed from the prices in `eon/agent/prices.json`. **A model that is not in that file is reported as `price unknown`, never guessed**, and a provider that reports no usage gives a lower bound rather than a bill.
- Prices change and the table does not update itself. It carries the source URL and the date it was read. Check it before you rely on the number.

## What the agent does

- Reads a goal in one sentence and works out what to watch, using a model you supply.
- Adds the goal to the local ledger, runs a check now, and reports what the check actually returned.
- Keeps notes between runs in `MEMORY.md` in the state directory (`remember`, `recall`).
- Records every model call and every tool call in the hash-chained audit log; `python3 -m eon audit-verify` checks the chain.
- Stops at a step cap instead of looping, and says it stopped.
- Hands a tool error back to the model rather than ending the run, so a refused goal can be fixed in the same run.
- Resumes a run that was cut off, from its last tool result.
- Refuses without a key, before any request is made.

## What the ledger does today

- Keeps goals in a local SQLite database: add, list, show, cancel.
- Watches three kinds of source: a Hacker News search, the edit history of a Wikipedia page, RSS or Atom.
- Writes a prediction before each check, then records what actually happened and compares the two.
- Reports in three lines: **Did**, **Found**, **Needs you**.
- Records a failed check as failed, leaves its stored list untouched, and says so in "Needs you".
- Keeps the raw response behind every check, compressed, with its URL, time, size and SHA-256, so a past report can be re-checked later (`eon evidence`).
- Keeps a hash-chained audit log, and `eon anchor` writes a record you can keep off the machine, so a rebuilt log or a replaced database gets caught.
- Gives each goal its own folder: `STATE.json` is the resume point, `GOAL.md` and `LOG.md` are readable mirrors, and `eon resume` refuses when the folder and the ledger disagree.
- Says why a goal stopped: `USER_CANCELLED`, `BLOCKED_INVALID_STATE`, `FOLDER_LEDGER_MISMATCH`, or `SOURCE_FAILING` after three failed checks in a row.
- Refuses a time of day it cannot honour, with a question, instead of accepting the instruction and ignoring that part of it.

## Tests

```sh
python3 -m unittest discover -s tests -t .
```

**191 tests in about 8 seconds. No network, no key, no packages.** The ledger's 130 use a fake fetcher; the agent's 61 use a scripted model and a stand-in for the one function that talks to a provider. One test opens a socket on the loopback address to prove a route that never answers is reported as a timeout; nothing leaves the machine.

A green suite is worth only as much as its ability to fail, so every agent behaviour is also broken on purpose in a copy of the tree, and the named test has to go red:

```sh
python3 tools/agent_red_green.py
```

Ten behaviours, ten deliberate breaks, ten red tests, each one green again when the line is restored. The recorded run is `design/evidence/agent_tests_red_green.txt`.

CI runs the same suite on Python 3.10, 3.11, 3.12 and 3.13; the run on this tree passed on all four.

## Where the code is

- `eon/` — the ledger: goals, the tick pipeline, the audit log, the evidence store, the goal folders. These are the same files as [eon-ledger](https://github.com/noah-hayes-dev/eon-ledger) at commit `dc0fa3c`, which now carries on here rather than there.
- `eon/agent/` — the loop: the model adapter, the tools, the run state, and the command line. `design/AGENT_CORE_LOOP.md` explains what was ported from the TypeScript fork and what was not.
- `tests/` — 191 tests. `design/` — design notes and recorded evidence. `docs/` — the browser demo (published from the eon-ledger repository today; the same three files live here).

## What is not finished

- **No chat channels.** You talk to the agent from a terminal, not Telegram or WhatsApp.
- **No shell tool, no approval queue, no self-improvement.** The tools listed above are the whole reach.
- **No background loop of its own.** Something else has to call `eon tick`; a run is one goal, once.
- **The browser demo is the ledger only**, and narrow: Hacker News and Wikipedia.
- **No trained model is connected.** The EON model (Arabic and English requests turned into structured goals) is not in this repo; the ledger's interpretation contract is tested with hand-written mock outputs only.
- **The loop is tested with a scripted model.** That proves the loop, not the judgement of a real model, and no run against a live provider is recorded here.
- **Tested by hand on Python 3.10.12** (191 tests, 11 Dec 2026); CI runs 3.10 to 3.13.

## The mark

`assets/eon-logo.svg` is the master, and it carries its own dark ground. `assets/eon-logo-transparent-512.png` is for dark backgrounds only: on white, the cream node and the amber side of the ring go faint. `assets/eon-banner-1280x640.png` is the wide version with the wordmark. `assets/eon-favicon.svg` and the 16 and 32 px PNGs are cut for small sizes, with a heavier stroke and no glow.

MIT. The upstream project this is forked from is credited in [NOTICE](NOTICE).
