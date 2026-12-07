<p align="center">
  <img src="assets/eon-logo.svg" alt="EON: an amber ring with one bright node" width="132">
</p>

<h1 align="center">EON</h1>

<p align="center"><b>Your own agent. On your machine, in your chats, keeping a record of what it learns.</b></p>

EON is a personal AI agent that runs on hardware you own and talks to you in the apps you already use. You give it a job, it does the job, and it tells you what it actually did. It is built as a fork of [OpenClaw](https://github.com/openclaw/openclaw) (MIT) with a patch series on top called **eon-core**.

**Status: this repository is being set up.** The agent code lands here, pushed from the machine it runs on. Until it does, this page describes what EON is. There is nothing to install from this repo yet, and no install command is published here until one has run from a clean machine.

## What eon-core adds on top of OpenClaw

- **Memory with sources.** Facts are saved with where they came from and loaded at the start of every turn, so an answer can point back at the thing that established it.
- **State it writes down.** EON keeps its own state on disk, checks itself after every real action, and reports on its own when something lands or breaks.
- **Operating rules in the code.** The rules it works under live in the repository, not in a prompt someone pastes: how it answers, when it holds a different view, and what it must not claim.
- **Model routes with a free one first.** It uses the free routes it can reach and falls back instead of stopping.

## Something working you can open now

The EON goal ledger, the rules-only piece of EON, is live in a browser tab: **[noah-hayes-dev.github.io/eon-ledger](https://noah-hayes-dev.github.io/eon-ledger/)**

Give it a topic, pick Hacker News or a Wikipedia page, press Start. It runs real Python inside the page, keeps its state in your browser, and writes the same three-line report the agent writes: what it did, what it found, what it needs from you. Nothing is sent to a server of ours.

<!-- SLOT: demo screenshot goes here (assets/eon-demo.png) once the agent runs and there is a real screen to show -->

## Install

EON runs as the `eon` command on the machine that runs it, installed from this repository.

- Node.js 24.16 or newer, or 26.1 or newer. Node 25 is not supported.
- Nothing else to sign up for: state, memory and credentials stay on that machine.

The exact one-line install is published here the day it has run from a clean machine. No command is posted before that, because an install line nobody has run is a guess.

<!-- SLOT: verified one-line install goes here, from the pushed tree -->

## What it needs

- A machine you own that stays on. EON runs there, not on a server of ours.
- A model route. A free one is the default.
- A chat account to reach it through. EON meets you where you already are.

## What it costs to run

- No paid tier and no hosted service. The code is MIT, inherited from OpenClaw.
- Model use is the only real cost, and the free routes come first.

## What is not finished yet

- The agent code is not in this repository yet. This page is the mark and the promise; the tree follows.
- No published build, no installer, no release.
- The demo above is the goal ledger, not the agent. The agent has no browser demo.

## The mark

`assets/eon-logo.svg` is the master, and it carries its own dark ground. `assets/eon-logo-transparent-512.png` is for dark backgrounds only: on white the cream node and the amber side of the ring go faint. `assets/eon-banner-1280x640.png` is the wide version with the wordmark. `assets/eon-favicon.svg` and the 16 and 32 px PNGs are cut for small sizes, with a heavier stroke and no glow.

MIT, inherited from [OpenClaw](https://github.com/openclaw/openclaw).
