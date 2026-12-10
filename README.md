<p align="center">
  <img src="assets/eon-logo.svg" alt="EON: an amber ring with one bright node" width="128">
</p>

<h1 align="center">EON</h1>

<p align="center"><b>An agent that keeps checking on something for days, and tells you what it actually did.</b></p>

<p align="center"><a href="https://noah-hayes-dev.github.io/eon-ledger/"><b>Open the live demo</b></a> &nbsp;·&nbsp; <a href="#install">Install</a> &nbsp;·&nbsp; <a href="#what-is-not-finished">What is not finished</a></p>

You give EON a goal and a public source. It checks the source on a schedule, remembers what it saw last time, and reports in three lines: what it did, what it found, what it needs from you. State is a file on your own machine, so it picks up where it stopped after a restart.

<p align="center">
  <a href="https://noah-hayes-dev.github.io/eon-ledger/"><img src="assets/eon-demo.png" alt="The EON demo running a check against Hacker News and writing its report" width="720"></a>
  <br>
  <sub>The live demo: real Python in the browser, a real check against Hacker News, the report it wrote.</sub>
</p>

> **Status.** The goal ledger runs today, and the install below is that code. The full agent, EON as a fork of an MIT-licensed open-source assistant with the **eon-core** patches, is not on this branch. Its tree is on branch `build-snapshot-2026-12-08`: a typecheck-only snapshot, no tests, no installer, no release.

## Five minutes

1. **[Open the live demo](https://noah-hayes-dev.github.io/eon-ledger/)** and run a check against Hacker News in the page. No install, no account.
2. Run the ledger on your own machine: the three commands under [Install](#install). It writes a report in three lines.
3. `python3 -m eon capabilities` prints what it can do, with the test behind each line.
4. `python3 -m unittest discover -s tests -t .` runs 130 tests in about 11 seconds. No network, no packages.

That is the whole claim: a small thing that runs, and evidence you can re-run.

## Install

Paste this block into a terminal. Python 3.10 or newer, no packages, no keys, no account:

```sh
git clone --depth 1 https://github.com/noah-hayes-dev/eon-ledger
cd eon-ledger
python3 -m eon goal add "New AI agent posts on Hacker News" --hn "ai agents" --every hourly
python3 -m eon tick
```

That adds a goal and runs one check against Hacker News. Run the check again and it tells you what changed:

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

Add `--json` before a command for machine-readable output. State lives in `~/.local/share/eon`, or `$EON_HOME`, or `--state DIR`.

Put `python3 -m eon tick` in cron or a timer when you want it to keep checking on its own.

## Where the code is

- **[eon-ledger](https://github.com/noah-hayes-dev/eon-ledger)** is the part that runs today: the goal ledger, the tick pipeline, the audit log, the evidence store, and the browser demo. The install block points there because that is the code that exists.
- **This repository** is where the agent goes: EON as a fork of an MIT-licensed open-source assistant with a patch series on top called eon-core. `main` holds the mark and this page. The tree currently sits on branch `build-snapshot-2026-12-08`, which typechecks only. It lands on `main` once it has been rebranded and tested.

The branch `build-snapshot-2026-12-08` is a snapshot of the upstream project as it stood on 8 December 2026, kept as a build reference for that work. It is upstream's code rather than EON's, it still carries the upstream name throughout, it is not maintained, and it will not be updated.

## What it does today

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
- `eon capabilities` prints this list from the code, with the test behind each item.

## What it needs

- Python 3.10 or newer. No other packages.
- Something to run `eon tick`: cron, a timer, or you.
- A public source with a stable address. No key, no signup.

## What it costs

Nothing. MIT, no hosted service, no paid tier. The only network traffic is the check it was told to make. If a model route is ever added, free routes come first.

## What is not finished

- **No language model inside.** You name the source with a flag. It does not read a sentence and work out what to watch. That interpretation layer is not connected.
- **No background loop of its own.** Something else has to call `eon tick`.
- **The agent is not here yet.** No chat channels, no shell tool, no approval queue, no self-improvement, no release, no installer for the agent.
- **The browser demo is narrow.** Hacker News and Wikipedia only. It runs while the tab is open and catches up on the checks it missed when you come back.
- **Tested by hand on Python 3.10.12:** 130 tests, all passing, 9 Dec 2026. CI runs the same suite on 3.10, 3.11, 3.12 and 3.13; the newest run, #47 on 9 Dec 2026, passed.

## The mark

`assets/eon-logo.svg` is the master, and it carries its own dark ground. `assets/eon-logo-transparent-512.png` is for dark backgrounds only: on white, the cream node and the amber side of the ring go faint. `assets/eon-banner-1280x640.png` is the wide version with the wordmark. `assets/eon-favicon.svg` and the 16 and 32 px PNGs are cut for small sizes, with a heavier stroke and no glow.

MIT. The upstream project this is forked from is credited in [NOTICE](NOTICE).
