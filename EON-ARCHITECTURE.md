# EON as an architecture, not a rebrand

Written 2026-12-07, before any code. This is the design for a system built for one person, and the
honest cost of getting there. Nothing here is a commitment; it is what the work looks like.

## What is actually here now

Measured on this fork tonight, counting non-test files that mention each shape:

| Shape | Files | What it assumes |
|---|---|---|
| `agents.entries`, `agents.defaults` | 118 + 172 | a fleet of agents inside one install |
| `--profile`, `OPENCLAW_PROFILE`, `resolveProfileStateDir` | 88 | several independent installs on one machine |
| `onboard`, `setup`, `configure` | 230 | a stranger installing a product |
| pairing, devices, identity, the hosted ID service | 578 | many clients, many devices, account linking |
| `channels.<id>.accounts` | 46 | several accounts per channel, for several people |
| gateway, auth tokens, session routing, control UI | the bulk of `src/gateway` | a server product with users |
| `doctor`, `migrate`, `backup`, `update` | 1284 | an install lifecycle for arbitrary machines |

That is not decoration on top of a personal assistant. It *is* the product, and every one of those
shapes leaks into the core path: a config that can describe a fleet, a prompt that has to say "the
user" instead of a name, memory partitioned per agent, sessions routed by tenant-ish keys.

Two things already point the other way, and they were cheap: the operating rules and the self model
now say who he is and who it serves, and memory is one store with provenance.

## What a one-owner EON looks like

1. **One process, one owner.** A single loop on his machine or his server. No gateway, no auth
   tokens, no tenants. A client is a transport, not a user: a message is accepted because it came
   from his verified handle on a channel he bound, and for no other reason.
2. **One config file that describes him.** His name and handles, the channels he bound with their
   credentials, the model accounts, the repos, the screen, the memory path, the permissions he
   granted. No `agents.entries`, no profiles, no per-tenant overrides. A key that implies a second
   person is a hard error with a migration message, not something quietly ignored.
3. **One memory.** Append-only, provenance on every fact, supersede instead of delete, plus one
   curated document about him that he can read and edit. Shared by every surface, because there is
   one owner.
4. **One loop.** Observe, decide, act, record. A turn is the only unit of work. Temporary helpers
   may exist inside a turn; nothing else owns state or survives it.
5. **His surfaces as adapters.** His repositories, his screen, his shell behind an approval gate,
   his mail and calendar, his phone. Each is a thin client of the loop, and each can be removed
   without touching the core.
6. **No marketplace.** A fixed, small tool set. Skills are files in his repository, not a registry,
   not a plugin API, not a manifest contract.
7. **Update by `git pull`.** No package manager, no release channels, no self-update service. A
   restart applies the change.

## What it costs, in days

Focused work by one engineer, with a build and test loop available, on a codebase this size.

| Phase | Work | Days |
|---|---|---|
| 0 | Freeze the current fork as known good; stand up build and test; write the one-owner config schema; list what is deleted versus kept behind a flag | 1 |
| 1 | The single loop and its transports, reusing the provider call path and tool plumbing; delete gateway, auth and session routing from the core path | 3-4 |
| 2 | One config file, owner identity, fail-closed validation, migration from today's `eon.json`; remove `agents.entries` and profiles from the core path | 2-3 |
| 3 | Memory and the curated document, retrieval across surfaces (tonight's store is most of it) | 2 |
| 4 | Adapters he actually uses, one at a time: GitHub, screen, shell with an approval gate, Telegram | 2-3 |
| 5 | The loop's own state: self model with real quota, account and run-history readers, the end-of-turn self-check | 2 |
| 6 | Packaging: `git pull` update, user service unit, logs he can read, one command that shows state | 1-2 |

**13 to 17 working days** for a core that does what tonight's EON does, and that estimate assumes the
build loop behaves. It does not include anything new.

## What it risks

- **The mobile app and control UI** speak the gateway protocol. Deleting the gateway breaks them.
  Keeping it keeps the tenant shape. This is the first decision, and it is his.
- **Install lifecycle** (`doctor`, `migrate`, `backup`, `update`) is about a thousand files that
  exist because installs are anonymous. A personal system needs a fraction: `git pull`, one backup
  script, a health line.
- **Multiple accounts per channel** goes away. If he wants a second number later, it returns as
  config, not as a feature.
- **Protocol identity.** The 472 files that carry `"openclaw"` as a wire value, the npm package, and
  the published plugins would be replaced rather than renamed. Any existing install becomes a fresh
  install, not an upgrade.
- **Tests.** The suite assumes the product shape. A rebuild gets a new, much smaller suite, and the
  old one is not a safety net for the new core.
- **The thing that works today** is a general agent with real integrations. A rebuild can produce a
  cleaner core that does less for a while. That gap is the actual cost, and it lands on him.

## Decisions this needs from him

1. Does he want the mobile app and the browser control UI? If yes, the gateway stays and the rebuild
   is partial. If no, phase 1 is much smaller.
2. One channel account each, or several numbers per channel?
3. Anything he wants to keep from the install lifecycle: automatic update, backup, health checks?

## Recommendation

Do not rebuild. Reshape in place, in ordered slices, each reversible, and delete product surface
where it reaches him before deleting it where it does not. That is what tonight started: the prompt
says one owner, memory is one store, and the config is heading for one file about him.

If he wants the rebuild anyway, phase 0 first: one day, reversible, and it ends with a schema and a
deletion list he can react to. Then decide against a running prototype rather than a plan.
