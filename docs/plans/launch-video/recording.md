# Launch video: recording and animatic

Part of [the launch video plan](../launch-video.md).

Status: built.

## Recording

### Content

Beats 7 to 11 need a real session, because the point is that an answer reaches the agent and the agent acts. Demo presses send nothing. Script the session in a small sample project in the inbox-ui VM, so the recording never writes to your real inbox. Record one short take for each beat, in order, in the same session. The cut keeps spans of each take at real speed and skips Claude's working time.

Beat 12 needs the same rows in all four apps, and presses that change nothing outside the recording. The demo gives both. Claude Code shows it without its notices with `/inbox demo recording`. Codex and Antigravity do in a build made with `INBOX_DEMO_RECORDING=1`, from their Show demo button. All four read the same sample data from `core/view/demo.ts`. `tools/videos/record/tall-sample.mjs` adds rows to it in a copy of the repo, so a tall window is full. The shipped sample stays as it is.

The demo's rows describe work on Visor, an app for AR glasses: adding pinch-to-dismiss to glances, the small cards the glasses show. Beat 12 answers "Dismiss a glance with a pinch, or a flick of the wrist?", opens the finding "Pinned glances drift in a dim room", and marks "Put on the glasses and pair them with this Mac" done.

Reason: the earlier demo rows described the inbox itself, such as "Hotkeys vanish on selected rows in ANSI", and beat 12 is where viewers read rows most closely.

### Frame and theme

- 1920×1080 at 60 fps, so the push-ins in beat 12 stay sharp.
- All four apps in the dark theme. Codex and the desktop app follow the system appearance. Set Antigravity's own theme to dark. Give the terminal a dark theme with colors, so the open row shows its fill and not only the `▌` bar the Auto theme draws.
- Run Claude Code with its fullscreen renderer, `CLAUDE_CODE_NO_FLICKER=1 claude`, in a terminal at least 110 columns wide. Its pane then docks beside the conversation instead of inline above the prompt, so beat 7 can show the question in both places. The takes confirm the docked pane stays open while Claude replies.
- Set the desktop app's own theme to System or Dark. Hide its sidebar, which lists your other sessions.
- For beat 12, set the VM's screen to 1024 by 1200 points and give each app a window of 1024 by 1161 points below the menu bar. Each column is 480 px wide and nearly the frame's height, so a shorter window would leave its lower third empty.
- Beat 12's terminal take uses Ghostty with Menlo at 13 pt. Ghostty draws the inbox's connector lines without gaps, and Terminal does not. Herdr's window in beats 7 to 11 is at 80% zoom, so the chat and the inbox pane both fit.
- Hide the menu bar, the Dock and notifications. Use a fresh account picture and a neutral project name.
- The cut masks the title bar's text, Claude Code's footer line, its tips, and the lines of its replies and tool calls that name an inbox item's id. Beat 12's terminal cut also masks the `/inbox demo recording` line and its reply.

### Clicks

Every press is a click, in all four apps. The VM's pointer does not show in the recordings, so the video draws one. It glides to each target and dips with a ring on each click.

- **One source for the clicks.** The timeline holds each click's point on the VM's screen and its lead: how long its result takes to show in that app. `drive.py` clicks at those points, and the video draws the pointer from the same points and times.
- **Hover in the take.** `drive.py` moves the VM's pointer onto each target 0.3 s before it clicks, so the target's hover state is in the take when the drawn pointer arrives. The pointer then stays where it clicked, as the drawn one does.
- **Beats 7 to 11.** `act.py` sends `click x y` commands and logs each one on the recorder's clock. The states take their times and points from that log.

Checked on the demo:

- A click on a tab switches to it, in all four apps.
- A click on Finds opens its first finding, in all four apps. No separate click opens it.
- A click back on Asks reopens the row that was open when you left it, in all four apps. In beat 12, that is the question that opened after the answer.
- A click on a row opens it, in all four apps.
- A click in the terminal's pane presses what is under it.
- A row ignores presses for its first 400 ms open, `PRESS_GUARD_MS` in `core/view/timing.ts`. So beat 12 clicks Done 0.9 s after the task opens. The finished task leaves by 14.1 s, before the end card starts.
- Ghostty passes the pointer's hover to Claude Code, so a hovered option lights in the terminal's take.

### Synchronizing the four columns

Record each app separately and line the four up in Remotion. `drive.py launch side-by-side <app>` reads the beat's click times from the timeline file. The recorder writes the host time of its first frame, and the driver logs each click on the same clock, so the two line up. `cut.py` reports the first frame that changes after each click, which is when its result shows. Each click's lead in the timeline should match it.

## Animatic

The animatic is the `launch` video in `tools/videos/`, the Remotion project that holds the inbox's videos, with its own `package.json`. [tools/videos/README.md](../../../tools/videos/README.md) describes the project and the parts every video shares. Remotion renders React components to video frame by frame. Pete bought a Company License for publishing the video.

- **The timeline** is `tools/videos/src/launch/timeline.ts`. It holds each beat's caption, start and length, and each state's time, click and still. It imports `SETTLED_MS` from `core/view/timing.ts` and `ROW_STATE_MS` from `core/view/row-motion.ts`, so a settled row holds for its real time.
- **The drawn thread** is `tools/videos/src/launch/thread.ts`, for its lines and when each appears, `tools/videos/src/launch/ThreadView.tsx`, which draws it, and `tools/videos/src/launch/HerdrWindow.tsx`, for the Herdr window around it, drawn to match the takes. Its text is written for the video. Its questions, idea and unmentioned insight are the ones the real session brings to the inbox in beats 7 to 9.
- **The pointer** is `tools/videos/src/shared/Pointer.tsx`.
- **Two cuts.** `launch` is the video. `launch-captions-off` is the same with no captions, to check that the pictures carry the story.
- **Stills.** Beat 12 has a still of each state in all four apps, taken from its clips. A column whose take is missing shows them instead. A beat with no take and no still draws a placeholder that names its app and state.
- **Where captures live.** Stills are in `tools/videos/public/launch/stills/<app>/<state>.png` and clips in `tools/videos/public/launch/takes/`. Git ignores both. The window sizes and inbox rectangles in `WINDOWS` are measured from the side-by-side takes, which the stills match within a few pixels. A take at another window size needs them measured again.
- **App labels.** Each app's label is its icon and name. Beats 7 to 11 show it above the footage. Beat 12's four columns show the plain name with no icon. The icons are copied from the installed apps into `tools/videos/public/icons/`, which Git ignores, since each is its maker's trademark. Pete checked each maker's brand rules.
- **Looks.** The captions and labels are set in Geist, an open font under the SIL Open Font License, loaded in `tools/videos/src/shared/fonts.ts`. The font files are committed in `tools/videos/public/fonts/` with the license in `OFL.txt`. The drawn thread is in SF Mono, so its letters differ a little from the font in Herdr's takes. Each caption line is white text on its own dark pill, 48 px, centered at the bottom, so it reads muted at the size of a feed. Each column's app label sits in a pill above it. The pointer is the macOS arrow, since all four apps run on a Mac.

To run it, install its tools once with `npm --prefix tools/videos ci`. Then:

- `npm --prefix tools/videos run studio` opens Remotion Studio, which lists both cuts.
- `node tools/videos/scripts/check.mjs launch` prints the caption report, the states each beat cuts off and any missing stills.
- `node tools/videos/scripts/check.mjs --render <cut>` also renders the cut to `tools/videos/out/` and writes the checks below.

The agent checks each render:

- ffprobe: 1920×1080, 60 fps, and the frame count the timeline gives.
- A caption report: each caption lasts at least 2 s, reads at no more than 20 characters per second, and overlaps no other.
- Stills at every click and every caption's first and last frame, read back.
- A contact sheet of one frame per second.
