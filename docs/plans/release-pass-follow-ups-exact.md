# Web and iPhone app: follow-ups

Part of [Scripted release pass: follow-ups](release-pass-follow-ups.md). These are gaps in the checks of the web app and the iPhone app in `exact/`.

Status: building. Each item stays until the change that does it lands.

- **No check types while the reply field moves.** When a row closes, its reply field moves to the top of the list. The new field once opened without the focus. The next letters were lost or pressed the open row's buttons. `exact/tools/send-check.ts`, which presses Send in the built web app, could keep typing for 5 seconds afterwards. It would then check that the field holds every letter. The iPhone app needs its own step.
- **No check sees whether a tap on Reply opens the iPhone keyboard.** A simulator with its hardware keyboard connected shows no keyboard at all. With it off, the first Reply after a page load still passed while later ones failed, because Safari opens the keyboard for the first field by itself. A UI test should turn the hardware keyboard off and tap Reply after a row was closed, after another Reply was discarded, and on Finds and Status. It would do so in the iPhone app and in a web view that shows the keyboard only for a tap, and check that Send sits above the keyboard. It would have caught #2149.
- **No check breaks one request at a time.** `exact/tools/send-check.ts` sends with every request working. A run that fails only `/api/receipt`, holds back only `/api/inbox`, or ends the session with a reply typed would catch a line that blinks, a second Send of answers the agent's computer has already taken, and a wrong reason under the field.
- **The iPhone app's driver repeats its random numbers.** `bun tools/exact.ts agent ios` starts each launch with the same seed. The first press of a second launch then reuses the first press's id, and the helper answers with the old receipt. Pass a new `--seed` for each launch, or a pass reads this as a press that does nothing.
