# Differences on purpose: the selected row's fill

Part of [the look map](../looks.md#differences-on-purpose).

Every look that fills the selected row with its own colors keeps that fill within `SELECTED_FILL_CONTRAST` of the page, and `tests/tones.test.ts` checks each one. The terminal is checked inline, docked and in 256 colors.

| Topic | Terminal | Desktop | Codex | Why | Where |
| --- | --- | --- | --- | --- | --- |
| The selected row's fill | A fixed neutral gray, `#303030` in the dark themes and `#e6e6e6` in the light ones. It fits both backgrounds the pane has: the terminal's own when inline, and the gray Claude Code fills a docked pane with. The ANSI themes, `auto` and a theme the mod does not know draw no fill, and mark the row with a `▌` bar in the key color. | One translucent color, `DESKTOP_RAISED`. | `--selected`: the text color mixed into the page by `SELECTED_FILL_SHARE`, 6% in light and 8% in dark. The web and iOS app mix theirs the same way. | A terminal cannot draw a translucent color, and a mod cannot read the terminal's background, so the gray assumes a page near `THEME_BACKGROUND`. A theme key cannot be mixed, so those themes have no quiet fill to draw. Herdr fills the row with the person's Herdr theme's own selection color, brought down to the limit where the theme's is stronger, and `herdr/tests/state-fills.spec.ts` checks its built-in themes and two theme files. omp's panel draws no fill, and marks the row with bold text and an accent cursor or chevron. | `core/view/tones.ts:SELECTED_FILL_CONTRAST`, `core/view/tones.ts:SELECTED_FILL_SHARE`, `hooks/pane/palettes.ts`, `codex/src/tab-css/base.css`, `exact/tools/prepare-client.ts`, `herdr/src/paint-highlight.ts` |
