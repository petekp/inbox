# Claude desktop capture

Use a dedicated macOS VM. The driver restarts Claude and temporarily replaces the VM's test Inbox plugin with a copy of the current design. Never point it at a personal installation. Keep the guest and its display exclusive to this job.

Use the [Studio dependencies](../README.md#run-it) plus SSH and uv on the host. The guest needs Swift. On the host, uv runs Python with vncdotool. The guest needs a signed-in Claude desktop app in dark mode, Accessibility for its SSH helper and a synthetic Code session. Set the app to load the test plugin directly from a folder. Use a test session without any personal data.

Supply the following environment variables to `npm run inbox-ui-studio:desktop` from the repository root.

| Variable | Value |
| --- | --- |
| STUDIO_GUEST | SSH arguments ending in the guest address. Include the jump host if needed. |
| STUDIO_SESSION | Local Claude desktop test session ID beginning with `local_`. |
| STUDIO_INPUT | Absolute path to the test session guard described below. |
| STUDIO_PLUGIN | Absolute guest path to the disposable plugin directory ending in `/inbox` or `/inbox-rel`. |
| STUDIO_VNC_LOG | Private local copy of the running guest's Tart log containing its loopback VNC URL. |
| STUDIO_JUMP | For a remote VM, SSH address of the Mac running Tart. |
| STUDIO_SSH_OPTIONS | Optional SSH arguments for noninteractive guest access, such as an existing control socket. |

The guard is an external executable supplied by the VM operator. It must accept `--guest <SSH arguments> --session <id> open` and `check`. Open only an approved synthetic session by ID. Return success only after verifying the active session. Refuse the request if the session cannot be verified. The driver retries a refused open once after startup. It never types into the chat.

Open the printed loopback URL. Choose **Claude desktop** to start capture. The helper copies the current hooks and core files, applies the same source substitutions as the apply command, and opens the demo on desktop attach. The temporary mod records a unique receipt when it renders Asks. The guest identifies the pane through Accessibility. The driver waits for matching pixels and geometry across successive frames. Only the pane crop goes to the browser.

Wait for capture to finish before stopping the server or VM. If SSH disconnects during a swap, check the directory beside the test plugin with the `.studio-` suffix. It holds the original plugin under `original` and a checked copy under `backup`. Restore the original before using that VM again.
