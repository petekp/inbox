# Web and iPhone app: follow-ups

Part of [Scripted release pass: follow-ups](release-pass-follow-ups.md). These are gaps in the checks of the web app and the iPhone app in `exact/`.

Status: building. Each item stays until the change that does it lands.

- **No check presses Send in the built app.** The specs in `exact/tests` call the functions in `exact/app.ts` and never run the `.contract` files. In #2124 `sendReply` in `exact/app-replies.contract` set `submittedText` and then passed it to `press`. An action reads every state as it was before the action, so each reply went out with no words. The helper refused it, and every spec passed. A step that builds the web app, opens it on `exact/tools/fixture.ts`, types a reply and presses Send would catch it, by reading the reply in the fixture's receipt.
- **No check types while the reply field moves.** When a row closes, its reply field moves to the top of the list. The new field once opened without the focus. The next letters were lost or pressed the open row's buttons. The step above could keep typing for 5 seconds after Send. It would then check that the field holds every letter, on the web and in the iPhone app.
- **The iPhone app's driver repeats its random numbers.** `bun tools/exact.ts agent ios` starts each launch with the same seed. The first press of a second launch then reuses the first press's id, and the helper answers with the old receipt. Pass a new `--seed` for each launch, or a pass reads this as a press that does nothing.
