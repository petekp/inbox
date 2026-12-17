# How each agent runs in the agent suite

`./scripts/eval.sh --suite agent` runs Claude Code and Codex by default. Add `--agent all` to include omp and agy, or select a single agent with `--agent`. The suite gives each selected agent the shipped guidance and a stand-in for the inbox, which uses the real tool descriptions, schemas and answers. `AGENTS.md` says when to run it and which options it takes. This page says how each agent gets the stand-in, which sign-in it needs, and what stops its runs.

A run the suite stops exits 3. A run that cannot be graded leaves its case without a result, and the suite goes on.

The results file records what each Claude Code run cost, as `costUsd`, and the suite prints their total at the end. Codex, omp and agy report no cost.

## Claude Code

Claude Code runs on Opus and gets an MCP server named `probe` (`evals/probe.ts`). A Claude run gets only the variables its sign-in needs, so your session's plugins do not load, and it stops when a plugin that is not built in loads. Claude Code has no shell in the suite.

## Codex

Codex gets the same MCP server. A Codex run gets an empty `HOME` and a temporary `CODEX_HOME` that holds only a link to `auth.json`, and runs with apps, plugins and Codex's bundled skills turned off. So it loads none of your skills, plugins, account apps or `AGENTS.md`. Before the cases, the suite asks Codex's app-server what a run would get, and stops unless that is only the probe, with no apps or skills. A Codex run also stops when it calls another MCP server, searches the web or runs a command that names your home folder. Codex offers its own MCP resource tools, such as `list_mcp_resources`, whenever a run has an MCP server, and no config turns them off. A run that calls one cannot be graded, and the suite goes on.

## omp

omp gets an extension, `evals/omp-probe.ts`, that registers `record`, `close` and `order_prs` as native tools, adds the guidance to the system prompt and delivers the inbox text as a hidden message, as `omp/src/host.ts` does. An omp run needs a Claude sign-in in your omp (run `omp`, then `/login`). It uses a temporary `HOME` that holds nothing of your omp config, and gets the sign-in's token from `omp token anthropic` through `ANTHROPIC_OAUTH_TOKEN`. It defaults to Claude Opus 5.5, and `--omp-model` picks another. Before the cases, one trivial omp run checks that the session offers no tool besides the probe's. omp runs with its `bash` tool under a `sandbox-exec` profile. Its shell can write only in the case's folder and the temp folder, and can connect only to port 443, which omp needs for its model API. So it cannot reach a server on your Mac, which Claude Code and Codex cannot reach either. A case that names a local URL then means the same for each agent.

## agy

agy, Antigravity's CLI, gets a plugin named `probe` in a temporary `HOME`, as the inbox installs its own plugin. The plugin holds the same MCP server, which lists its tools with the `_meta` that makes agy declare each one to the model, as `antigravity/src/server.ts` does. It also holds a hook, `evals/agy-probe-hook.ts`. The hook gives the guidance at the root conversation's SessionStart and the inbox text at its first PreInvocation, as `antigravity/src/hook.ts` does, and gives a subagent neither. It approves each call to a probe tool, as the inbox's permission hook does. It marks each text it gave with a file beside the case's, and a run whose model was not given the guidance or the text it was due cannot be graded. The guidance names the probe's tools, `mcp_probe_probe_record` and the rest, in place of the inbox's.

An agy run needs agy signed in. The temporary `HOME` holds nothing of your agy config but a copy of the sign-in file, `~/.gemini/antigravity-cli/antigravity-oauth-token`. The inbox's own agy model call links that file instead, but its agy has no shell. The run's shell can read the copy, and your own file by its full path, but cannot change either, since the sandbox lets it write only in the case's folder. A refresh lands in the copy, which goes with the case's folder after the run. The home also trusts the case's working folder, and the run starts with `--dangerously-skip-permissions`, as omp's runs start in yolo mode. It runs under omp's `sandbox-exec` profile without the network limit, since agy may talk to its own local server, and with one more rule, below, that keeps it from the keychain. The run defaults to `gemini-4-neon-medium`, and `--agy-model` picks another that `agy models` lists.

Before the cases, the suite builds such a home and runs `agy plugin list` and `agy models` in it, which call no model. It stops unless the only plugin is the probe, with its one MCP server, agy's log shows the sign-in kept from the keychain, as the next section says, and the sign-in lists the model. An agy run also stops when its transcript shows a call to another MCP server, a web or browser tool, a browser subagent, an argument that names your home folder, or a step that names one of the harness's files, including lines agy's own reader would skip. These checks read the transcript after agy exits, so they stop the suite after such a call, not before it. A run that agy ended in an error, whose last model step failed, or whose transcript has a line agy's reader cannot read, cannot be graded. The reply is the text of every model step in the run's conversation, from its `transcript_full.jsonl`, and the shell commands come from its `run_command` calls.

### The keychain

agy 1.5.32 keeps its sign-in and its plugins' secrets in the macOS login keychain, which it reaches only by running `/usr/bin/security`. A temporary `HOME` has no login keychain, so each try opens macOS's "Keychain Not Found" dialog on your screen. Every agy process either suite starts therefore runs under a `sandbox-exec` rule that refuses `/usr/bin/security` (`evals/agy-keychain.ts`). It also gets agy's own switch `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, so its sign-in store reads and refreshes the sign-in file and never tries the keychain. The plugin secret store has no such switch: agy tries the keychain at each start, the sandbox refuses it, and agy keeps those secrets in a file in the temporary `HOME`. No agy started by the suites opens a keychain dialog, or reads or writes your keychain. `agy --version` and `agy plugin list` do not try the keychain.

The suites' preflights check this before any model call. Each reads agy's log of its no-model start, `agy models` in the agent suite and the session it opens in the ledger and Status suites. It stops with exit 3 unless agy logged both "Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set" and a try at `/usr/bin/security` that the sandbox refused. A newer agy that drops the switch, reaches the keychain another way, or no longer tries it at start fails the check, and the failure names the missing line. That start already ran, so in such a case it may have opened one dialog.

The Antigravity host is not affected: its model calls run agy with your own `HOME`, so agy uses your login keychain as it does in your own sessions.

### Built-in skills

agy unpacks its own built-in skills and a `swarm` plugin into each new home, and no setting this suite found turns them off. A person's agy has them too. The `swarm` plugin is a side panel for the Antigravity app, with no MCP server or hook, and `agy plugin list` does not list it.

## agy's inbox model in the ledger and Status suites

The ledger suite (`./scripts/eval.sh`) and the Status suite (`./scripts/eval.sh --suite status`) take `--agent agy`, and `--agent all` runs Claude, Codex and agy. Neither has an omp route. An agy run calls the inbox model through the agy host's own `acpAsk` in `antigravity/src/inbox-model.ts`, with the Antigravity host's texts. Each call runs as it does in the host, in its own `agy acp` process and agy data folder, with a custom agent and `INBOX_MODEL`. `evals/agy-model.ts` sets up the route.

The run gets a temporary folder whose `HOME` holds only a copy of the sign-in file. Each call's environment keeps only `PATH` and `USER` from yours, with `HOME` and `TMPDIR` in that folder, agy's auto-update turned off and its sign-in kept in a file. Each call's agy runs under the sandbox rule that keeps it from the keychain, as "The keychain" above says. Each call's agy folder links that copy, as the host links your own file. When agy refreshes the sign-in, it replaces that link with a file of its own in the call's folder, so calls running at once never write the copy. The suite makes the copy read-only, so an agy that wrote through the link would fail instead of racing. It deletes the temporary folder when the run ends, also on an error, Ctrl-C, `SIGTERM` or `SIGHUP`. Your own sign-in file is never written.

Before any model call, the suite opens one session the same way, sets the model and `thought_level` and sends no prompt, so the model never runs. It stops with exit 3 when agy has no sign-in, cannot open the session, says the session runs on another model or at a `thought_level` other than `low`, the low effort the other hosts ask for, or its log does not show the sign-in kept from the keychain. Otherwise it prints the model and `thought_level` agy says the session runs on, and the results file records them as `agySession`. `--preflight` runs only this check. agy does not say which model answered a call, how many tokens it used or what it cost. An agy run records `INBOX_MODEL` as the requested model and leaves the rest empty. A call has the host's limit of 120 seconds and no token limit.

In the Status suite, a replay step's target pools the runs of every selected agent, so `--agent all` judges agy's runs together with Claude's and Codex's.
