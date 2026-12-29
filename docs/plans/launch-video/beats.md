# Launch video: beats

Part of [the launch video plan](../launch-video.md).

Status: built.

## Beats

Times are targets. Each caption stays on screen at least 2 seconds.

| # | Time | Picture | Caption |
| --- | --- | --- | --- |
| 1 | 0–3 s | A drawn Herdr window with a Claude Code chat already under way: your one short prompt, the agent's short reply, the two files it read and the paragraph after them. The picture holds still, with its caption whole from the first frame. | A chat session starts simple enough. |
| 2 | 3–7.4 s | From that same picture, replies stream in faster and faster: tool calls, diffs and paragraphs. Questions, a side note and a promising idea are marked as they pass, then scroll away. The questions and the idea are the ones the real session in beats 7 to 9 brings to the inbox: whether glances follow your head, whether to keep the `onTap` alias, and that `frame()` re-sorts every glance 90 times a second. | Then things begin to pile up. |
| 3 | 7.4–12.4 s | The camera pulls back to the whole thread, too small to read. Labels pop in one after another, top to bottom, where the questions, the side note and the idea sit in it. Each label is a dark chip with an edge and a line icon in its mark's color, and a thin leader draws out to its lines. Nothing glows. Labels that would overlap stack apart. | Questions and ideas get buried. |
| 4 | 12.4–16.4 s | The other labels leave one after another, and the blue "Unmentioned insight" label moves up beside the agent's "Thinking…" line as the camera pushes in on the agent's thinking. It noticed that the gaze dwell timer survives looking away, and decided to leave it. The reply never mentions it. Beat 9 shows the same bug as an issue in the inbox. | Some aren't even surfaced. |
| 5 | 16.4–22.4 s | Back at the prompt, you type a numbered reply, one line per point, and send it. | You diligently respond, point by point. |
| 6 | 22.4–26.4 s | The agent replies with a numbered list and new questions. You start typing "1." again. | Again, and again... |
| 7 | 26.4–31.9 s | Recorded: Claude Code in Herdr. The drawn thread shrinks away and Herdr's window arrives with an empty right side. The inbox pane slides in from the window's edge, outlined, with an "Inbox" label. A question in the reply gets the amber Question mark from beats 2 and 3. The mark moves to the question's row as it lands in the inbox, the reply dims, and the camera pushes in on the inbox. | Inbox gives your agent one organized place for everything that needs a decision. |
| 8 | 31.9–39.9 s | The pointer clicks the question. It opens with its answers ready. A click on one sends it as your message, and the row reads the answer, with Undo. The row leaves, and Claude makes the change. | The agent anticipates your answers, as it should. |
| 9 | 39.9–48.4 s | A click on Finds shows two things the agent noticed outside its task: an issue, open with Fix, File issue and Discuss, and an opportunity below it. A click on Fix hands the issue to the agent, and the opportunity opens with Do it and Discuss. A click on Asks leads into beat 10. | Your agent has somewhere it can surface issues and opportunities, with next steps. |
| 10 | 48.4–54.9 s | Back on Asks, you answer the other question in the chat instead. When the agent replies, the row closes on its own. | Your agent keeps track of what's been completed so it doesn't hang around. |
| 11 | 54.9–60.8 s | A click on Status shows the goal, a step done, and one in progress with the question it waits on. The camera's push-in lands on the music's hit at 57.6 s. | Status gives you a higher-level view, with goals and milestones that keep you and your agents focused. |
| 12 | 60.8–76.8 s | Four apps side by side, each labeled. See below. | Same inbox. At home in each app. |
| 13 | 76.8–82.8 s | End card: the streams of light that left beat 12's rows flow across the frame and braid together through the word "inbox", in mono type with a blinking block cursor. The repo's address appears under it. |  |

Every beat with footage names its app in a band above the picture: "Claude Code in Herdr", "Claude Code", "Claude desktop app", "Codex" or "Antigravity". In the VM, Codex runs inside the ChatGPT app. The drawn thread in beats 1 to 6 has no label: its window is drawn as Herdr with Claude Code in it, so the video opens in the app beats 7 to 11 show. It has no inbox pane, since beats 1 to 6 are about what gets lost in the chat.

The video starts on the chat with no title or intro before it, which Pete asked for. Frame 0 is a whole picture because GitHub shows a video's first frame until someone plays it. The prompt, the agent's reply and the caption are clear of a play button in the middle.

Beat 11 sits between beats 10 and 12 because the story goes from single items, a question and a finding, to where the whole piece of work stands, and then to every app. It is three bars of the music long.

Beat 10 shows an answer typed in the chat. Outside beat 12, the video shows no task only you can do, such as signing in to gh.

The end card shows two lines and nothing else:

```
inbox
github.com/petekp/inbox
```

Reason: a viewer can't type install commands from a video. The repo's README has them.

The streams stand for the noise of the thread, and the braid for the inbox turning it into one signal. The word is lowercase Geist Mono with a block cursor, as typed at a prompt. The background is near-black with a faint violet and magenta bloom behind the word. Pete chose each of these from mocks.

The end card is `tools/videos/src/shared/EndCard.tsx`, a WebGL 2 shader. Each stream is three fine threads of light, with each color channel set slightly apart, as light through a prism. The colors are magenta, violet, blue, cyan and amber. A few streams pass close to the lens, large and out of focus, and a few sit far behind. The light has bloom, motion blur, a horizontal lens streak that flares when the braid reaches the word, a slight color fringe toward the frame's edges, film grain and a vignette. Pete chose this look, "Fiber", over wide twisting ribbons. Every frame depends only on its time, so Remotion can render frames in any order.

Rendering needs Chrome's GPU backend. `tools/videos/remotion.config.ts` sets it to ANGLE, for the studio and for renders.

### How beats change

No beat changes on a hard cut. Elements enter and leave on their own:

- **Captions** rise in word by word and drop out 0.3 s before their beat ends, so one is gone before the next arrives. In beats 7 to 11 the caption sits in its own band below the footage, so it never covers what it describes.
- **The thread's labels** pop in one after another in beat 3. As beat 4 starts, all but "Unmentioned insight" leave one after another, and that one moves up beside the agent's "Thinking…" line.
- **The drawn thread to the footage.** In beat 7's first 0.35 s, the drawn window shrinks and fades. Herdr's window arrives as it goes, so the two barely overlap.
- **Footage** dissolves over 0.25 s wherever the take jumps forward, inside a beat or between beats.
- **The camera in beats 7 to 11** frames the part of the window that changes, so the inbox's text reads: a close-up on the inbox in beats 7 and 8, the rows and the reply beside them in beat 9, the prompt while the answer is typed in beat 10, and the Status in beat 11. It pulls back to the whole window at the end of beat 11.
- **The four apps to the end card.** The end card starts 0.8 s before its beat. Each column's rows dim, blur and sink back, left first. As they go, lines of text in the rows light up, one stream to a line. Each starts flat along its line and in focus, then bends away, grows toward both edges and drifts to its own depth. The end card's background fades in under them. `ROW_LINES` in `timeline.ts` holds where those lines are, measured from the current footage.
- **Beat 11 to the four apps.** Herdr's window slides off to the left over 1.2 s, with its label and pointer. The four apps come in from the right side by side, close behind it, and land together at 1.23 s, on a beat of the music. Some window is on screen all through the change. Herdr leaves the frame because beat 12 shows other apps, and shrinking it into the terminal's column would read as one app turning into another.

Reasons for beat 7: viewers have never seen the inbox, and beats 1 to 6 already show Herdr with a chat in it. So the pane has to be the thing that changes on screen. It arrives on its own, carries its name, and receives the amber mark viewers learned in beats 2 and 3 as "a question you'd miss".

## The side-by-side beat

Four columns, left to right: Claude Code in Ghostty, the Claude app, Codex in the ChatGPT app and Antigravity. The app's plain name sits above each column, with no icon, and stays there until the end card starts. All four show the same rows, and every click's result shows at the same moment in all four. Each window is about as wide as it is tall, so a column 480 px wide is filled with rows to the bottom of the frame.

Reason for this order: it moves from the most familiar host to the newest, and puts the two Claude apps next to each other, so the step from terminal to desktop reads as one product in two forms. Pete picked four columns from mocks when Antigravity joined.

| Time in beat | Picture |
| --- | --- |
| 0–2 s | Herdr's window from beat 11 leaves to the left, and the four apps slide in together right behind it. Each window is whole, so the viewer recognizes each app by its chrome. |
| 2–4 s | Each column pushes in to its inbox, starting just above the inbox's own tabs, so the app's bar is out of the frame. The columns push in left to right, 0.2 s apart, so all four are at rest, with their pointers showing, before the first click. |
| 4.3–5.8 s | All four answer the same question at the same moment. The answered row folds to its title, "Sending: Pinch" and Cancel, and stays that way through the next clicks. In all four the next row opens. |
| 5.8–7.2 s | A click on Finds in all four. It opens the same finding in each. |
| 7.2–14 s | A click back on Asks at 7.2 s, a click on the same task at 8 s, and a click on Done at 8.9 s. The pointer then fades out in place. The caption comes in at 10 s, centered at the bottom. Undo drains in each, drawn the way that app draws it, and the task leaves. |
| 14–15.2 s | Hold on the four settled lists. |
| 15.2–16 s | The rows dim and blur as the end card's streams pull out of them. |

What the viewer should take from it: the same rows, in the same order, with the same actions and the same results. Only the drawing differs, and each one matches its app: monospace in the terminal, native buttons in the desktop app, a web panel with motion in Codex and Antigravity.
