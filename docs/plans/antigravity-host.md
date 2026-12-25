# Antigravity host

Status: building. The agy host, shared Node adapters and agent evaluation harness are on `next`. The plugin is not in the release on `main` yet. See [Before the host ships](#before-the-host-ships).

The Antigravity CLI (agy) publishes sessions to Herdr. The host runs for interactive agy in the foreground of a Herdr terminal with the inbox look installed. The [file map](../looks/files-antigravity.md) lists the implementation. The [developer guide](../developing.md#antigravity) explains how to build the local plugin.

## Where it stands

Checked on 2026-12-10 and 12-11 against agy 1.5.28 and Herdr's `hc` 0.1.23.

| Blocker | State | Page |
| --- | --- | --- |
| B1: delivering a press as a message | Live CLI delivery checked with a draft. The graphical pass remains open. | [blockers](antigravity-host/blockers.md#b1-delivering-a-press) |
| B2: the inbox model call | Resolved, with limits | [blockers](antigravity-host/blockers.md#b2-the-inbox-model-call) |
| B3: deciding when the plugin is the host | Resolved | [blockers](antigravity-host/blockers.md#b3-activation) |
| B4: turn and dialog state, including Esc | Resolved | [blockers](antigravity-host/blockers.md#b4-turn-and-dialog-state) |

Decisions and limits:

- The model call signs in through a link to the person's agy token file. Pete chose this for v1 on 12-11, with the remaining asks filed upstream.
- The model call runs as a custom agent whose file replaces agy's prompt. One built-in tool is still offered and refused. So the ledger and Status evals must run on this route before it ships.
- agy asks the person before every MCP tool call. A plugin PreToolUse hook answers `auto_approve` for the inbox's own tools, which removes the prompt, and `ask` for every other server's, which leaves agy's own prompt. Pete chose this route on 12-11. The install writes no allow rules into the person's agy settings.
- agy loads the inbox's tools on demand. Past agy's customization budget, agy drops always-loaded plugin tools without saying so, and keeps tools it loads on demand ([#1752](https://github.com/petekp/inbox/issues/1752)). The model reads a tool's schema file, then calls it through `call_mcp_tool`.

## What v1 must do

v1 must do two things beyond the shared inbox.

- It shows what waits on the person. When agy opens a permission prompt or a question, the inbox lists it as an open ask, with its kind and text.
- It is never stuck on Working. A turn ends at agy's Stop hook. When the terminal's status leaves `working` and no Stop follows, the host ends the turn itself. Esc and a denied permission end a turn that way.

Both come from Herdr's terminal status. agy reports its state to the terminal through an escape sequence, and `hc events` passes each change on. No agy hook fires for either case.

## Features

[The feature notes](antigravity-host/features.md) describe the events the host supplies. The [current agy table](../../core/domain/clients-antigravity.ts) records support for each feature. The [differences table](../looks/differences-antigravity.md) explains where agy depends on Herdr or cannot offer a feature.

The parity check requires a documented reason for differences. It does not establish live coverage for features marked `full`.

## Spikes

Every design point was seen in a disposable probe before it went into this plan. [spikes](antigravity-host/spikes.md) records each probe with its versions. Where only a workaround exists, it says so and names the upstream change that would remove it.

## Before the host ships

- Run the Draft row of agy's [live release pass](../release.md#4-run-the-live-pass-in-each-look) with a person typing in agy. The live CLI check used an attached terminal and the Herdr controller without a graphical window.
- The ledger and Status evals on the `agy acp` route with the custom agent.
- A first run of the agent eval for agy, `./scripts/eval.sh --suite agent --agent agy`. Its harness is built, and its preflight passed on m2 with no model call, in a signed-in test home. A case run there with an unreadable sign-in stopped before agy started the probe, so no run has yet shown the probe's tools reaching the model.
- A probe of a hook that crashes or times out on PreInvocation and Stop. agy's default hook timeout is 30 seconds [doc].
- `agy plugin validate --strict` on the built plugin in `check.sh`, skipped where agy is not installed, as on CI.
- Live pass of the `Antigravity.app` desktop side pane (`aux_pane` + `ui/message`). Activation, hook payloads, `_meta["antigravity.google/conversation_id"]`, `ui/message` on idle, `+` -> **Inbox** with `visibility: ['app']` on `inbox_view`, and `agy acp` from the desktop MCP server are verified on `hub-2.43.1` / `agy 1.6.4`; cancelling a turn in `Antigravity.app` 2.43.1 emits no `Stop` hook and marks the last transcript step `status: CANCELED` (handled in `isTranscriptTurnEnded`).

## After v1

- A Herdr envelope field for a host's notice, shared by every host, so the look shows a dead agy server or an unreadable payload. In v1 those go to the Herdr log.
