# Code and docs

Part of [the Herdr look plan](../herdr-look.md).

Status: proposed. This page records the original design. The pane has shipped. See the [current Herdr file map](../../looks/files-herdr.md) and [release checks](../../release-herdr.md).

## Where the code goes

A new folder, `herdr/`, holds the look. It follows `omp/`: the decisions import only shared modules, and one file imports `herdr`, the module for the app's state and effects. Painting does not fit one file under the size limit, so `main.ts` and the `herdr/src/paint-*.ts` files may import `gpui-kit` and `gpui-base` to draw. The files that decide what to draw import neither, so they stay testable without Herdr.

| File | Role |
| --- | --- |
| `herdr/src/main.ts` | The mod's entry: the `View` class, its tasks and its `render`. The only file that imports `herdr`. |
| `herdr/src/follow.ts` | Picks the session to show from focus, panes and labels. Pure, so it is tested without Herdr. |
| `herdr/src/files.ts` | Reads an envelope and builds a press file. Checks `format`, and runs `upgradeSession`. |
| `herdr/src/draw.ts` | Maps the shared view and plans to element descriptions, in plan order. |
| `herdr/build.ts` | Bundles `main.ts` and the shared modules into `herdr/mods/inbox/main.js`, with `mod.json`. |
| `herdr/tests/` | Tests for `follow`, `files` and the plan order in `draw`. |

**A build trap the spike hit.** Bun's browser target replaced `import * as fs from 'fs/promises'` with an empty object, even with `fs/promises` marked external. The spike's first press then failed with "not a function". The look should use only the `herdr` module's file calls, and `herdr/build.ts` should fail when the bundle holds an empty stand-in for any module.

## Shared-code changes

- **`core/domain/text.ts`: a fallback for `Intl.Segmenter`.** Herdr's runtime has no `Intl`, and `text.ts` builds an `Intl.Segmenter` at load, so the shared modules do not load in a mod as they are. The probe loaded them with a global stand-in. That is wrong for a shipped mod: Herdr's mods share one global object, so a global stand-in leaks into every other mod. `text.ts` builds its segmenter only when `Intl.Segmenter` exists. Otherwise it splits text with a regular expression that keeps a base character with its combining marks, and an emoji sequence joined by U+200D, together. The runtime supports `\p{…}` in regular expressions. Cell widths matter only to terminal looks, which always have `Intl`, so the fallback changes only where the Herdr look cuts a title.
- **`core/view/rows.ts`: `Look` includes `'herdr'`.** It is not terminal-like, so `rowTitle`, `feedbackText` and `helpKeys` follow the desktop look's text. `helpKeys` lists the Herdr look's keys.
- **`core/view/row-motion.ts`** holds the shared row state machine. See [the look](look.md#every-state-and-every-move).
- **`core/remote/herdr.ts`: the app target,** labels and envelope. `herdrTarget(env)` picks the multiplexer pane or the app terminal. `herdrLabels(tokens)` turns today's tokens into `inbox.` labels. `herdrEnvelope(host, agent, session)` builds the published file. `pressFile(text)` reads and checks a press file. Every host calls these, so the format lives in one place. The file is about 2,000 tokens now, so it has room.
- **The press follow-ups leave `runPress`.** `hooks/mod/mod-press-run.ts:runPress` mixes the terminal pane's scroll and Undo bookkeeping with what any press needs afterwards, such as `wakeForDone`. The second part moves into a function that both the pane and the Herdr press path call. The spike called `press()` alone, so its Done never woke the agent.
- **Each host's publish and press watch.** In `hooks/register.tsx` or a module beside it, `codex/src/host.ts` and `codex/src/server.ts`, and `omp/src/host.ts`, as [Data and presses](data-and-presses.md) describes.

`scripts/check-structure.mjs` gains `herdr/`'s rule: its files import only shared modules, only `herdr/src/main.ts` imports `herdr`, and only it and the `herdr/src/paint-*.ts` files import `gpui-kit` and `gpui-base`.

## Feature entries

The Herdr look is a look, not a host. Each host publishes for it and applies its presses, and those parts differ by host. So it gets one `FeatureId`, `herdr-look`, with an entry for each client in `core/domain/clients.ts`:

| Client | Entry | Reason |
| --- | --- | --- |
| `claude-code` | `different` | The mod cannot watch a folder, so a press reaches it through a wake label it reads with `hc events`. |
| `codex` | `different` | Codex's SessionEnd hook removes its labels and file. A Codex that ends without it stays until the next Codex there gets its first prompt. Whether `codex queue` reaches a CLI session is open. |
| `omp` | `full` | omp watches the press folder in its own process and clears its labels when it shuts down. |

`herdr-sidebar` keeps its id, and its three entries are rewritten for the app's labels.

## Look-map rows

The look map is `docs/looks.md` and its parts in `docs/looks/`.

- **Files.** A new part, `docs/looks/files-herdr.md`, with a row for each file in `herdr/src`. The structure check reads every `docs/looks/files-*.md`. The `core/remote/herdr.ts` row in `files-shared.md` changes, and `core/view/row-motion.ts` gets a row there.
- **Differences on purpose, by host.** `herdr-look` gets a row in `differences-hosts.md` for Claude Code and Codex, and one in `differences-omp-host.md` for omp. The `herdr-sidebar` rows change in both.
- **Differences on purpose, by look.** A new part, `docs/looks/differences-herdr.md`, compares the Herdr look with the Codex tab, the nearest look. Its rows start with:

  | Topic | Herdr look | Why |
  | --- | --- | --- |
  | Who draws | A program apart from the host, from a published file | Herdr's mods run in Herdr's process. |
  | Press delay | A press reaches the host when the host reads its file, after a file watch or a wake label | A press crosses a process boundary through a file. |
  | Following focus | Shows the session of the focused terminal in its tab | One pane can serve several agents in a tab. |
  | Motion | GPUI transitions on opacity, height and position | Herdr has no CSS. |
  | Reduced motion | Animates until Herdr reports the setting | Herdr exposes no reduced-motion setting yet. |

  The structure check learns this part as the table for the `herdr` look, the way it tells the omp table apart by its file name.
- **Owners.** `owners-rows-and-feedback.md` names `core/view/row-motion.ts` as the owner of row states. `owners-ledger-and-sessions.md` names `core/remote/herdr.ts` as the owner of the envelope and the press file.
- **After you change X.** `docs/looks/after-a-change.md` adds the Herdr look to every check that lists the looks.
- **Elsewhere.** `GLOSSARY.md` adds the `herdr` look, the published session and the press file. `AGENTS.md` lists five looks and adds the Herdr bundle's build step. The README gains Herdr install steps.
