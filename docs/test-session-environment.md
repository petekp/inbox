# The environment of a test session

A test session that loads the mod, the Codex plugin or the omp extension must not reach your real inbox, question history or Herdr app. Give it its own environment.

- Every host keeps the question history in `$XDG_STATE_HOME/inbox/questions`, else `~/.local/state/inbox/questions`. Give a test session that loads the mod, Codex plugin or omp extension its own `XDG_STATE_HOME`, so it leaves your real history alone. The Codex server gets `XDG_STATE_HOME` through `env_vars` in `codex/plugin/.mcp.json`, so its session summaries and the presses it applies use the same folder as the hooks. Inside a Herdr app terminal, `hc` keeps its socket under `XDG_STATE_HOME`, and a long path fails with "socket path … too long", so the host sets no labels. Use a short folder that holds a `herdr-core` link to `~/.local/state/herdr-core`.
- A session started inside a Herdr app terminal inherits `HC_TERMINAL_ID` and `HERDR_APP_HOME`. A test session then publishes to the real app home and can update the mod installed there. Start it without them, or with a scratch `HERDR_APP_HOME`.
