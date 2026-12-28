# Web and iPhone app: follow-ups

Part of [Scripted release pass: follow-ups](release-pass-follow-ups.md). These are gaps in the checks of the web app and the iPhone app in `exact/`.

Status: building. Each item stays until the change that does it lands.

- **No check types while the reply field moves.** When a row closes, its reply field moves to the top of the list. The new field once opened without the focus. The next letters were lost or pressed the open row's buttons. `exact/tools/send-check.ts`, which presses Send in the built web app, could keep typing for 5 seconds afterwards. It would then check that the field holds every letter. The iPhone app needs its own step.
- **The iPhone app's driver repeats its random numbers.** `bun tools/exact.ts agent ios` starts each launch with the same seed. The first press of a second launch then reuses the first press's id, and the helper answers with the old receipt. Pass a new `--seed` for each launch, or a pass reads this as a press that does nothing.
