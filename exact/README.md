# Exact Inbox: early alpha web and iPhone apps

The web and iPhone apps are an early alpha. You build and run them from a clone, and they have rough edges. A local helper lists compatible agent sessions under the configured Herdr Core. Both clients can browse their inboxes. It can follow the isolated demo or an explicitly selected existing Herdr session. The existing Inbox plugin owns the session's ledger, model updates and actions.

The source here includes Asks, Finds, Status and PRs. You can open a
question inline on Status, switch between sessions or browse a fleet.
Which actions work depends on the selected session and its write access.
Replies stay with their session and row. A confirmed delivery clears only
the text that was sent.

The Codex client is the reference for visual and feature parity. The chosen layout expands a question in the list, keeping the next ask visible. The [roadmap](../docs/plans/exact-inbox-roadmap.md) covers session navigation, parity and the eventual handoff from the existing Codex chat.

## Run it

Build on a Mac with Bun, rustup and Xcode. The setup command installs the pinned framework prerequisites into the repository's ignored `.derived-data` folder. The framework revision is declared in [tools/paths.ts](tools/paths.ts). The setup and native build need substantial disk space and CPU time.

From this folder:

```sh
bun run setup
bun run agent:start
bun run agent:status
```

The demo agent uses a separate Claude configuration, workspace and Core socket under `.scratch/exact-prototype`. It asks about a fictional release note. Its model calls use the user's existing sign-in, and Inbox also runs its normal ledger and Status calls. The launcher limits the available tools for the demo. The tested session's asks came through the automatic ledger update, not direct `record` calls.

Start the local helper with the intended private HTTPS origin and the exact Tailscale user permitted to reach it:

```sh
INBOX_ORIGIN="$INBOX_PRIVATE_URL" INBOX_TAILSCALE_USER="$INBOX_OWNER_LOGIN" bun run start
```

It binds only to `127.0.0.1:8877`. Open it on this Mac with:

```sh
bun run open
```

This opens Inbox in your default browser and gives that browser its own access. Run it once for each browser. The access lasts until you clear the browser's cookies, or 400 days. After that, or in another browser, a page says "Open Inbox from your terminal", and you run the command again. To give another browser access, make it the default first. The newest 32 browsers keep their access.

The address is `http://127.0.0.1:8877`, not `localhost`, since a browser keeps access for each separately.

Pair each phone, tablet and browser that uses the private address once:

```sh
bun run pair
```

It shows a code of 8 digits. Open the Inbox app or the private address on the device, and enter the code there. The code works once, within five minutes, and five wrong tries end it. A page saved to the home screen before its browser was paired needs its own code.

To see the devices that have access, run `bun run devices`. To remove one, pass its id, as in `bun run devices remove 3fa9c1`. A removed device stops at its next request. At most 32 devices can be paired.

Every request needs a device's key. There are three exceptions. Two work only at the private address: the app's icon, and a file you download from a row. The third is what a file you open from a row shows. All three still need the owner's login at the private address.

A page you open from a row runs in a sealed frame, which cannot send a key. Its address holds a random token instead. The token opens only that page, the files beside it that the page names, and pictures in the page's own folder, for up to 30 minutes. It ends when you press Done. The page cannot reach Inbox, the helper's other addresses or the network. The helper saves a hash of each key in the `devices` folder of `.scratch/exact-prototype`, one file for each device. Only your account may read that folder. When it can be read by others, no device gets in until you set its mode back to `0700`.

Configure the same origin as `API_BASE_URL` in an untracked `.env.local`, then build both clients:

```sh
bun run build:web
bun run build:ios
```

`build:web` writes the web bundle to `exact/dist`, outside `.derived-data`, so clearing build caches does not take the web app down. It writes to no other folder, and stops when `exact/dist` holds files that are not a web build. If `exact/dist` is missing, `/` answers 503 with the build command while `/api/*` keeps serving the iOS app. If `exact/dist` is older than its source at helper startup, the helper still serves it and logs the rebuild command.

The build also takes five of the framework's `:has()` selectors out of the style sheet, because they freeze long pages in WebKit. When a framework update changes one, or adds another with `:disabled` or `:enabled` inside `:has()`, the build stops and names it. Update `DROPPED` in `exact/tools/web-styles.ts` then. It also corrects how the framework ends a row's height move, which blanked the whole row for one frame. When a framework update draws that move another way, the build stops and names `exact/tools/web-moves.ts`. A build that fails leaves the last one in `exact/dist`.

Exact's own `serve` builds the page again when a source changes, and that build keeps the slow selectors and the blank frame. Run `bun run build:web` after a change instead.

`build:ios` produces a simulator app. Every command here that can build the iPhone app first edits the framework's iPhone source, so the icons of a view that leaves fade with the view, and a tapped row that closes keeps its form until the form has faded. When a framework update changes one of the edited lines, the build stops and names `exact/tools/ios-leaving.ts`. For a paired iPhone, Exact needs an Apple Development identity and a provisioning profile covering the app and device:

```sh
DEVELOPMENT_TEAM="$INBOX_APPLE_TEAM" bun tools/exact.ts ios --device --phone "$INBOX_IPHONE_UDID" --json
```

The setup command installs both simulator and physical-device build libraries. When compiling on a separate Mac, `ios --device --unsigned --json` produces a device app for local signing. Sign its embedded libraries and app with the existing development identity, and embed the matching profile before installation. An unsigned build cannot run on an iPhone.

After reviewing the machine's existing Serve configuration, a separate private listener can expose the helper:

```sh
tailscale serve --bg --https=8443 http://127.0.0.1:8877
```

The installed Tailscale client carries requests from the browser and iOS device. The helper answers only at its own local address and the private origin. On the private origin it checks the device's key, the login that Tailscale names and the browser's origin. It exposes Inbox reads and validated presses; Core's unrestricted API stays local.

The current installation can also keep its origin, owner login and port in `.scratch/exact-prototype/private-connection.json`. Environment variables take precedence. This file and `.env.local` contain installation details and remain outside Git.

Use the wrapper for Exact commands so builds keep their scoped caches, disable framework feedback and keep the simulator window hidden:

```sh
bun tools/exact.ts agent ios --sim "$INBOX_SIMULATOR_ID" "clock data" "clock +10" tree
```

An app built with a local `API_BASE_URL`, such as a fixture's, shows the pairing screen too. Run `pair` with that helper's folder and port, as in `INBOX_RUNTIME_ROOT="$FIXTURE_ROOT" INBOX_PORT="$FIXTURE_PORT" bun run pair`. A helper with a private origin pairs devices only there. An app that uses the Mac's own address cannot download a file from a row. To open a fixture in a browser, run `open` with the same settings.

The wrapper keeps the simulator window hidden. The simulator itself is managed by macOS and must be shut down and removed separately when disposable verification ends. An iOS Simulator build does not establish signing or installation on a physical iPhone.

To stop the demo agent, run `bun run agent:stop`. Stop the helper by its process ID. Remove only this prototype's Serve listener with `tailscale serve --https=8443 off` when it is no longer needed.

## Connect an existing agent session

The helper reads `.scratch/exact-prototype/session-connection.json` when it starts. This selects the Core to browse and the default session. Catalog metadata is saved privately in `session-catalog.json` beside it to retain ended and disconnected identities across helper restarts. How much waited in each session when it was last read is saved beside it in `last-reads.json`. Without that file, it follows the isolated demo. To select an existing session, the file needs these fields:

- `session`: the terminal's current `inbox.session` label.
- `terminal`: its local Core address.
- `socket`: the absolute path of that Core server's socket.
- `appHome`: the absolute path of Herdr's settings folder, which contains `inbox/sessions`.

Use the running agent terminal's metadata to obtain the session and terminal values. Restart the helper after changing the file. Removing it and restarting returns to the demo. The demo start and stop commands always address the isolated demo, even while the helper follows a real session.

Remote hosts are configured in the private `.scratch/exact-prototype/remote-hosts.json` array. Each entry names `name` (the configured Core machine), `id` (its verified Core machine identity), and `appHome` (its absolute Inbox publisher folder). Verify those values on the remote host before enabling the entry. Restart the helper after changing configuration. Reads require the configured machine identity to be connected and the envelope to match its running agent and session.

The helper checks the selected session, terminal and publisher before accepting a press. It does not follow Herdr's focused tab or a replacement conversation. Receipts keep their original connection, so changing the selected session cannot redirect an earlier reply or its confirmation. An ended session shows as disconnected and keeps local draft text.

Wide web uses a session rail. iOS and narrow web use a Sessions tab. Each viewing device saves its own navigation and drafts.

For published Herdr sessions, the legacy path accepts replies only for the pinned trial. Set `INBOX_EXPERIMENTAL_PROTOCOL=2` only after acceptance of the matching host and clients. Compatible local and configured remote publishers can then accept commands and report delivery. The helper checks the publisher's protocol, clock and private file access before sending.

Sessions found through local summaries use a separate press folder. The [scoped inbox guide](../docs/plans/scoped-inbox-hosts.md) describes how the host reports the result.

## Client compatibility

Current clients request `/api/view` with `schema` set to the value of [`VIEW_SCHEMA`](wire-schema.ts). This version supports grouped rows, Status controls, scoped views and PR display.

The first-generation client omits `schema` or sends `schema=1`. The helper returns that client's exact fields, including nested rows and actions. For any other valid schema version, the helper returns HTTP 426 with an update message. Clients keep their cached snapshot and saved drafts.

Exact's native decoder rejects unknown fields. When a wire `shape` in [`model.contract`](model.contract) changes, bump `VIEW_SCHEMA` and update `WIRE_SHAPE_FINGERPRINT`. The [wire schema test](tests/wire-schema.spec.ts) checks that the fingerprint matches the contract.

The helper checks the PR actions advertised by the host. File actions read the exact file the current row offers, up to 25 MB, or 5 MB from another machine. A page can load up to 100 files beside it, 60 MB in all. The iPhone app shows the file over the row. A browser opens it in a tab, and the row says when the tab did not open. For a web link, a browser reports only that it requested an opening.


## Connect a desktop Codex chat

The desktop connection is optional. It uses the installed Codex Inbox host, preserving its ledger, update loop and original tab. It does not create a Herdr terminal or copy a chat into another host.

In the Codex plugin's data directory, create `companion.json` with mode `0600`:

```json
{
  "enabled": true,
  "sessions": [{ "id": "<existing-chat-id>", "name": "<chat-name>" }]
}
```

Only listed chats with an existing saved Inbox can be opened. An unreadable saved Inbox stays unavailable; removing its entry withdraws access. The original Codex tab keeps its own drafts and viewing state. Drafts are not transferred from the original tab.

In the helper's private runtime directory, create `desktop-hosts.json` with mode `0600`:

```json
[
  {
    "socket": "<codex-data-directory>/companion/bridge.sock",
    "profile": "<sha256-of-canonical-codex-data-directory>",
    "name": "<computer-name>"
  }
]
```

`name` is what the iPhone and web pages call that computer. Leave it as `""` to use this Mac's own name.

The profile is the SHA-256 of the UTF-8 canonical data-directory path. The helper verifies it against the socket's response. Both configuration files and the socket must belong to the current user and be private. The loader creates its socket directory with mode `0700`.

A first installation of the companion loader requires restarting Codex. Later handler updates reload through that loader on the next request. The connection is disabled when `companion.json` is absent or not enabled. Removing access takes effect on the next request; it does not cancel an already admitted command.

Catalog reads start no model work. Opening a chat uses the host's existing guarded recovery. Replies and viewer updates use the same durable host operations as the other private clients. This connection does not remotely approve host permission dialogs.

## Offline use

Each device retains bounded recent views and its own drafts. Unavailable hosts show the last loaded view as read-only. Explicit access refusals are not treated as network outages. Cached views do not make the web app's HTML available when its host is unreachable; an already loaded web app and the installed native app can retain their data.

The installed web and iOS clients have no sample-inbox control. Shared sample data remains in developer fixtures for testing. Upgrades discard saved demo navigation and return to the previous real session.

## Updating the private clients

Install the matching helper before the web and iOS clients. The newer clients use a POST view request and explicit recovery requests. Keep the previous helper and client artifacts together for rollback. A 404, 405 or 415 view response from an older helper leaves an existing snapshot read-only with an update message. An access refusal still hides it.

Recovery reconciles a saved operation; it does not create a new send. If the helper has no receipt for that operation, it records a final not-sent result and leaves the text as a draft. A deliberate Send creates a new operation. Older requests without an operation identity may explicitly retry a known refusal, stale result or failure; recovery never reopens those results.

The client sends viewer activity at the beginning of an input burst and on its periodic schedule. An in-flight heartbeat coalesces later activity into one update using the latest session and view state.
