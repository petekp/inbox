# Antigravity host

Status: building. Pete chose go on 12-11. The host is built on `next` after #1404 merges, starting from the skeleton on `agy-skeleton`.

This plan puts the inbox in agy, the Antigravity CLI. agy draws no inbox panel of its own. So the host publishes each session to Herdr, and the Herdr look draws it, as it does for Codex and omp in a Herdr app terminal. One host id, `antigravity`, covers the CLI now and the Antigravity desktop app later.

The host is built in three steps, each gated:

1. A skeleton on the unmerged branch `agy-skeleton` proves each blocker in code. That branch carries #1404, the node-host extraction by lunetics, rebased onto `next`.
2. Pete chose go on 12-11. #1404 merges as lunetics' work, and the host is built on `next`.
3. The host merges only after the release pass in the inbox-ui VM. No installable agy plugin folder goes on `next` or `main` until `docs/release.md` covers agy.

## Where it stands

Checked on 2026-12-10 and 12-11 against agy 1.5.28 and Herdr's `hc` 0.1.23.

| Blocker | State | Page |
| --- | --- | --- |
| B1: delivering a press as a message | Resolved at the Herdr level. The live run must confirm a send from agy's own plugin into agy. | [blockers](antigravity-host/blockers.md#b1-delivering-a-press) |
| B2: the inbox model call | Resolved, with limits | [blockers](antigravity-host/blockers.md#b2-the-inbox-model-call) |
| B3: deciding when the plugin is the host | Resolved | [blockers](antigravity-host/blockers.md#b3-activation) |
| B4: turn and dialog state, including Esc | Resolved | [blockers](antigravity-host/blockers.md#b4-turn-and-dialog-state) |

Decisions and limits:

- The model call signs in through a link to the person's agy token file. Pete chose this for v1 on 12-11, with the remaining asks filed upstream.
- The model call runs as a custom agent whose file replaces agy's prompt. One built-in tool is still offered and refused. So the ledger and Status evals must run on this route before it ships.
- agy asks the person before every MCP tool call. A plugin PreToolUse hook answers `auto_approve` for the inbox's own tools, which removes the prompt. Pete chose this route on 12-11. The install writes no allow rules into the person's agy settings.
- The inbox's tools are marked always loaded. agy then shows the model their descriptions and argument descriptions, as it does not for tools it loads on demand.

## What v1 must do

v1 must do two things beyond the shared inbox.

- It shows what waits on the person. When agy opens a permission prompt or a question, the inbox lists it as an open ask, with its kind and text.
- It is never stuck on Working. A turn ends at agy's Stop hook. When the terminal's status leaves `working` and no Stop follows, the host ends the turn itself. Esc and a denied permission end a turn that way.

Both come from Herdr's terminal status. agy reports its state to the terminal through an escape sequence, and `hc events` passes each change on. No agy hook fires for either case.

## Features

The feature table in `core/domain/client-features.ts` has 87 entries. 39 need events only a host can supply: the 34 that `core/domain/clients-herdr.ts` marks `host`, and 5 more that the Herdr look draws from host data. [features](antigravity-host/features.md) decides each of the 39 for agy.

The other 48 follow one rule. The Herdr look draws them from the published session. Their data comes through the `SessionHost` members every host implements, such as `gh` and `refreshPrs`. So agy's entry copies the Herdr look's entry: 34 `full`, 13 `different` and 1 `unsupported`, with the look's reasons. The look's tests back them, together with the session script test that `docs/adding-a-host.md` requires of every host. One live check backs the rule as a whole: a real agy session in a Herdr app terminal, drawn by the look.

Every `full` entry in agy's table is backed by a test or a live check that [features](antigravity-host/features.md) names. `scripts/structure/clients.mjs` checks only that a non-`full` entry has a row in "Differences on purpose". Making it also require the backing for a `full` entry is a change to the shared check, and needs Pete's yes.

## Spikes

Every design point was seen in a disposable probe before it went into this plan. [spikes](antigravity-host/spikes.md) records each probe with its versions. Where only a workaround exists, it says so and names the upstream change that would remove it.

## Before the host ships

- A live run of real agy inside a Herdr app terminal, on m2 or in the inbox-ui VM. It checks a press sent from agy's own plugin, a person's unfinished draft, and the look drawing the session. Herdr's handling of agy's status was checked by replaying agy's recorded escape sequences into a terminal on m2, where agy is not installed.
- The ledger and Status evals on the `agy acp` route with the custom agent.
- A first run of the agent eval for agy, `./scripts/eval.sh --suite agent --agent agy`. Its harness is built, and its preflight passed on m2 with no model call, in a signed-in test home. A case run there with an unreadable sign-in stopped before agy started the probe, so no run has yet shown the probe's tools reaching the model.
- The host turns on only once the Herdr look is installed, so a person without it pays for no model calls.
- A probe of a hook that crashes or times out on PreInvocation and Stop. agy's default hook timeout is 30 seconds [doc].
- `agy plugin validate --strict` on the built plugin in `check.sh`, skipped where agy is not installed, as on CI.
- The rest of `docs/adding-a-host.md`: the `ClientId` and feature table, the session script test, the host in `evals/agent.ts`, rows in "Differences on purpose", and `GLOSSARY.md`, `AGENTS.md` and the README.
- `docs/release.md` steps for agy: install, sign-in, the permission hook and the Herdr look.
- A check of the Antigravity desktop app. Its data folder suggests it loads the same plugins, but launching it would take over Pete's screen, so it was not run.

## After v1

- A Herdr envelope field for a host's notice, shared by every host, so the look shows a dead agy server or an unreadable payload. In v1 those go to the Herdr log.
