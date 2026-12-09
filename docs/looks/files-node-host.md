# Files: shared Node host adapters

Part of [the look map](../looks.md#files).

| File | Role |
| --- | --- |
| `node-host/atomic-write.ts` | Shared Node adapter. Private directory (`0o700`) and file (`0o600`) helpers, atomic temp-write + rename with temp cleanup on failure (`atomicWritePrivateFile`), and `nodePublishFiles`. |
| `node-host/pid.ts` | Shared Node adapter. `isPidRunning`, which checks whether a local OS process is running. |
| `node-host/herdr-log.ts` | Shared Node adapter. `herdrLog`, writing bounded diagnostics to `herdr.log` in the state folder with private file modes. |
| `node-host/command-log.ts` | Shared Node adapter. `nodeCommandStore`, `commandsPath` and `removeCommands`, backing Codex and omp session command logs over `core/runtime/command-store.ts`. |
| `node-host/summary-files.ts` | Shared Node adapter. `summaryFiles`: Node's file calls for session summaries and the state folder sweep, shared by Codex and omp. |
| `node-host/press-files.ts` | Shared Node adapter. Node's file calls for reading press files (`pressFiles`) and the Herdr app files (`startFiles`), `watchedPresses`, which follows a press folder with `fs.watch` and reads it again half a second after the watch starts, since a watch can miss a write made as it starts, and `unrefEvery`. |
| `node-host/preview-pages.ts` | Shared Node adapter. `nodePreviewPages`: question preview pages written through `core/runtime/preview-pages.ts` with private file modes. |
| `node-host/question-history.ts` | Shared Node adapter. `questionHistoryPlace`: the question history file store and kept-session reader for Node hosts. |
| `node-host/clipboard.ts` | Shared Node adapter. `copyToClipboard`: copies text via `core/runtime/clipboard-commands.ts` with a 5,000 ms timeout for both Codex's `exec` and omp's direct spawn. |
| `node-host/lock.ts` | Shared Node adapter. `withLock` and `tryWithLock`: a lock on a file path that separate processes of a host share, which a lock of a process that ended gives up. Codex's hook, update and MCP server processes use it. |
| `node-host/detached-update.ts` | Shared Node adapter. `detachedUpdate` and `STATUS_REFRESH`: start a host's update entry in a detached process, so a long model call still finishes. Codex's hook and server use it. |
| `node-host/local-presses.ts` | Shared Node adapter. `followLocalPresses`: a host server watches every session's folder under `presses/` in the state folder, and the `summaries/` folder, and applies the presses of each session whose summary names this server's host process. Takes the host's `ClientId`. |
| `node-host/viewer-files.ts` | Shared Node adapter. A session's viewer leases, in `<id>.viewers.json` beside its state, so a heartbeat leaves the state file alone: `fileViewerStore`, `readViewers` and `removeViewers`. Codex uses it. |
| `node-host/session-state.ts` | Shared Node adapter. `statePath` and `sessionFileStore`: a host's one-JSON-file-per-session state store, with `readState`, `updateState` under the file's lock (saved by a temp file and a rename, pruned with `pruned`, its command log and viewer leases followed), `pruneSessions`, `useQuestionHistory` and `recordMatchesNow`. The host gives its empty state and the upgrade of a saved one. `lockedCommandStore`: a session's command log from `node-host/command-log.ts`, under a lock file of its own of the same cross-process kind. Codex uses both. |
