# Launch video: the draft, its review and the music

Part of [the launch video plan](../launch-video.md).

Status: built.

## The draft

The draft is 82.8 seconds. Renders from the original `launch-video/` project are in `launch-video/out/` of the checkout that made them: the draft as `draft.mp4`, and the first draft, which told the earlier story, as `draft-1.mp4`. To render the draft again, to `tools/videos/out/launch.mp4`, run:

    node tools/videos/scripts/check.mjs --render launch

- **Beats 1 to 6** are the drawn thread.
- **Beats 7 to 11** replay five takes of one real Claude Code session in Herdr, clicked with `act.py`.
- **Beat 12** replays four side-by-side takes, clicked with `drive.py`. In each app, every result shows within about 0.17 s of its time in the timeline.
- **Watch the render, not Studio.** Studio's preview in the terminal browser draws the takes black. The same browser plays each clip when it is opened on its own.
- **The takes of beats 7 to 11 show `next` at `0d70fbf`,** version 0.10.1, recorded on 2026-12-21.
- **The four takes of beat 12 show `next` at `d7d0d5a2d`,** version 0.11.1, recorded on 2026-12-28 with the rows `tall-sample.mjs` adds.

### How it is made

The tools are in `tools/videos/record/`. The takes are in `tools/videos/takes/launch/` and the cut clips in `tools/videos/public/launch/takes/`. Git ignores both.

**Every capture uses the newest build of `next`**, including changes not yet released. Before each recording session, build from its HEAD and install it in the VM for Claude Code, the Claude app, Codex and Antigravity. Check that each app runs that commit, and note the commit beside the take. Takes recorded on an older build showed fixed bugs and had to be recorded again. An installed copy updates only when the version goes up, so load the build from its own folder with `CLAUDE_CODE_PLUGIN_DIRS` and turn the installed copy off.

1. **The demo without its notices.** In Claude Code and the Claude app, run `/inbox demo recording`. In Codex and Antigravity, build the tab with `INBOX_DEMO_RECORDING=1`, then press Show demo. Either way the demo shows no notice line, no "Demo:" prefix and no Hide demo. Never commit the bundles from that build.
2. **The recorder.** `record.swift`, compiled to `out/record`, records with ScreenCaptureKit and writes the host time of its first frame. It runs inside the VM, started over SSH by `guest.py`, and records the display. macOS sometimes ends a screen recording on its own, from under a second to about 90 seconds in. The recorder then starts a new stream into the same movie. While the pointer holds still, the recording can show a change only at the next mouse or key event, though the app drew it on time.
3. **The hand.** `hand.js` runs in the VM, reads commands over one SSH connection, and posts each key or click within a few milliseconds.
4. **Beat 12.** `drive.py launch side-by-side <app>` plays the timeline's clicks for one app and logs them. Each click goes early by its lead, so its result shows on time. The leads in `LEADS` are measured from the takes. They differ between takes by up to 0.1 s, so read the frames around each click after a take. The recording can miss a click's result until the next mouse or key event, so `drive.py` moves the pointer one point and back after each click. Start each take from a fresh demo, and wait about 5 s for the sample's answered row to settle:
   - **Claude Code.** `/inbox demo recording` turns the demo off. Run it again to start fresh.
   - **The Claude app.** Start a new session and send one message. Then send `/inbox demo recording`. As a session's first message, `/inbox` is not recognized as a command.
   - **Codex.** The demo lives in the server's memory, one per conversation. Quit and reopen the ChatGPT app to start fresh, then press Show demo in the same conversation. A `dev.json` in the plugin's data folder points Codex at the recording build. A tab without Show demo is running the release.
   - **Antigravity.** Open a conversation, then its Inbox pane, and press Show demo. Choose a conversation with made-up text, since a strip of it shows beside the pane.
   - **Pane sizes.** Each app's window is 1024 by 1161 points, on a VM screen of 1024 by 1200. The side panes are dragged to about half its width. `hand.js` has a `drag` command for the pane edges, and System Events sets a window's size.
5. **Beats 7 to 11.** They come from one real Claude Code session on Haiku in Herdr, in a sample project in the VM, an agent you wear in AR glasses. Herdr ran with its own `HERDR_APP_HOME` and `XDG_STATE_HOME`, so its sidebar held only the sample project. `act.py` sends each command and logs it on the recorder's clock. The project's settings deny Claude Code's question dialog, so Claude asks in its reply and the inbox records the question.
   - **Before the take,** a setup prompt seeds the inbox with a question and findings: "Read src/glances.js and src/gaze.js. Don't change code yet. Ask me one question: should glances follow my head, or stay pinned where I leave them? If you notice a bug, or a chance to improve something, in those two files, record it as a finding." The two files hold one planted bug, in the gaze dwell timer, and one slow spot, the sort in `frame()`. With these files the setup gave one issue and one opportunity. Earlier versions of the files gave extra issues, so check the Finds count after the setup turn.
   - **The take's prompt** is "Rename onTap to onPinch in src/gestures.js and its callers, keeping onTap as an alias for now. Run the tests, summarize the change file by file, then ask me whether to keep the alias for one release." When the prompt asked the question first, the agent answered it itself and no question arrived.
   - **Click the prompt before typing.** The inbox pane keeps focus after a click in it, and a typed letter there presses the answer with that key.
   - **Mouse input in Herdr** goes over the VM's VNC server, which `act.py` uses when `VM_VNC` is set. A first click on a Herdr pane only gives it focus, so click a blank part of the pane before the take.
   - **Beat 11's Status** needs a goal, a finished step, a step in progress and one ahead. Give the agent a goal with several steps, do two of them, then ask for a third whose reply leaves a question open.
6. **The cut.** `cut.py` crops a take to its app window, resamples it to 60 fps, covers the rectangles `--mask` names, each for the whole clip or part of it. Mask the account name, the app's tips and the model's name, which the Claude app shows under its prompt and Codex and Antigravity show inside their own. A take logged by `act.py` needs the window's bounds: Herdr's were `0 25 1024 688`. It writes the clip's size and window to `tools/videos/src/launch/takes.json`.

### After a new take

- After any new beat 12 take, measure the rows' lines of text in the frame at 75.7 s and update `ROW_LINES` in `tools/videos/src/launch/timeline.ts`, so each stream still starts on a line. Measure `PANES` there too: each pane's left edge, its width and the top of its tabs.

## Review of the second draft, 2026-10-15

Claude checked frames of the second draft against all of Pete's feedback. The second draft is kept as `out/draft-2.mp4`. Each finding below has what changed in the third draft, `out/draft.mp4`.

| # | Finding in the second draft | What changed |
| --- | --- | --- |
| 1 | The two-line caption in beats 9 and 10 covered the opportunity's buttons and the prompt. | Captions under footage sit in their own band below the picture. |
| 2 | Beats 8 to 10 showed the whole window, so the inbox's text was about 9 px tall. | The camera frames the part that changes. |
| 3 | Beat 10's row showed ✓ and never left, under "so it doesn't hang around". | The take jumps ahead so the row leaves on screen. |
| 4 | The terminal's title read "caffeinate", and beat 11's terminal showed the `/inbox demo recording` command and its reply. | The cut covers both. |
| 5 | Beat 10 to 11 cross-faded two inboxes at full size, then showed the terminal alone in a mostly black frame. | The take changes under a brief blur, and the other apps arrive while the terminal shrinks. |
| 6 | After Done, the pointer rested on the next task's Done, so all three apps lit it. | The pointer moves off the rows after Done, in the takes and in the drawn pointer. |
| 7 | The end card's flare washed out "inbox", and the address read for about 1.5 s. | The braid dims behind the word, and the address shows for about 3 s. |
| 8 | The terminal lit a hovered row before the drawn pointer reached it. | The drawn pointer arrives when the take's pointer did, 0.3 to 0.9 s before each click. |
| 9 | The checkout sample app was dry. | The sample is Visor, an agent you wear in AR glasses, in all four takes and the drawn thread. |
| 10 | The prompt's grey suggestion showed the answer before the inbox did. | The session take turns prompt suggestions off in the project's settings. |
| 11 | The first 0.6 s is black. | The video opens on a whole picture, since GitHub shows a video's first frame until someone plays it. |
| 12 | Each jump in a take dissolved two sharp scrolls of the same text over each other. | Both layers blur briefly while they overlap. |

## Music

The music is "Focus Flow", minimal 4/4 IDM at about 123 BPM, made by Pete in Suno. A bar is 1.95 s. The track starts on the video's first frame, from 5 s into the track, so the track's own shape follows the story:

- **Beat 1:** a strong hit that starts a bar lands on the first frames.
- **Beats 2 to 6:** it builds slowly as the replies pile up.
- **Beat 7, at 26.4 s:** the full groove comes in as the inbox first appears.
- **Beat 10, from 51.8 s:** it breaks down.
- **Beat 11, at 57.6 s:** the groove comes back as the camera lands on the Status.
- **Beat 12, at 63.5 s:** the four apps push in, three bars later.
- **The end card:** it fades out over the last 4 s.

`MUSIC` in `tools/videos/src/launch/timeline.ts` holds the file, both offsets and the fade. A beat before beat 7 that gets longer or shorter moves the picture against the track, so `trimBefore` has to move by the same amount the other way. The file is `tools/videos/public/music/focus-flow.mp3`, and Git ignores that folder, because the track is for the post and not for sharing in this repo.

Suno's terms grant commercial use only on a paid plan. Pete confirmed the track was made on one.
