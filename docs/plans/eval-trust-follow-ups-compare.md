# Evals the release can trust: `--compare` follow-ups

Part of [Evals the release can trust: follow-ups](eval-trust-follow-ups.md).

Status: building. Each item stays until the change that does it lands.

Each item names what it would catch.

- **Ctrl-C during `--compare` leaves both temporary folders behind.** SIGINT exits before `finally` runs, stranding `inbox-compare-ctrl-*` and `inbox-compare-codex-*` in `tmpdir()`. A signal handler that cleans both folders before exiting would catch it.
- **`--compare` with `--case` prints `"108 of 108 impacted"` and leaves `omitted` empty.** Explicit `--case`/`--replay` overrides bypass the cap without narrowing the printed impact summary to the explicit filter. Reporting explicit selections cleanly without implying the full corpus was compared would catch the misleading summary.
- **One candidate-only Status code hold failure blocks `--compare`.** Saved December receipts show 5 hold failures across 1,326 runs, so a single sporadic candidate-only hold failure can false-block a clean change. Testing hold failures statistically or separating deterministic vs model-induced holds would catch false blocks.
- **A Status rule that applies in only 20% of runs and then always fails is flagged only ~50% of the time in `--compare`.** Counting "no opportunity" as not failed in `tallyTrials` fixes candidate-only regressions (`18/18` vs `0/0`), but a rule whose opportunity itself occurs in only ~20% of runs has an unconditional failure rate of ~20% even when it fails every time it applies, which Stage 1 at 18 runs/arm screens in only about half of runs. A conditional-on-opportunity secondary check or higher run count on sparse-opportunity replays would catch regressions on low-opportunity rules reliably.
