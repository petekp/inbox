// The launch video's beats, from the shot list in docs/plans/launch-video.md: each beat's length, its caption,
// and what the screen shows from which second.

import type { RowLines } from '../shared/EndCard'
import type { CameraMove, Point, Rect } from '../shared/geometry'
import type { Segment } from '../shared/Footage'
import type { MusicCue } from '../shared/Music'
import type { State } from '../shared/states'
import { captionMarks, FPS, HEIGHT, place, totalFrames, WIDTH } from '../shared/video'
import type { CaptionSpan, Cut, VideoSpec } from '../shared/video'
import { sideBySide } from './side-by-side'

/** `launch-captions-off` is `launch` with no captions, to check that the pictures carry the story. */
export const VARIANTS = ['launch', 'launch-captions-off'] as const
export type Variant = (typeof VARIANTS)[number]

/** The apps beat 12 shows side by side, left to right. */
export type ColumnLook = 'terminal' | 'desktop' | 'codex'
export const COLUMNS: ColumnLook[] = ['terminal', 'desktop', 'codex']
export type Look = 'herdr' | ColumnLook
export const LOOK_NAMES: Record<Look, string> = {
  herdr: 'Claude Code in Herdr',
  terminal: 'Claude Code in Terminal',
  desktop: 'Claude app',
  codex: 'Codex in the ChatGPT app',
}
/** An app's icon in public/icons/. */
export const appIcon = (look: Look) => `icons/${look}.png`

/**
 * Each app's window still, in pixels, and where its inbox sits in it. `rows` runs from the left edge of the tabs to
 * the right edge of an open row, and from the top of the tabs, measured from the side-by-side takes. Beat 12 pushes
 * in from the whole window to the rows. The sizes are those of the takes' clips, and the stills in public/stills/ are
 * frames from them.
 */
export const WINDOWS: Record<Look, { width: number; height: number; inbox: Rect; rows: Rect }> = {
  herdr: {
    width: 2620,
    height: 1760,
    inbox: { x: 1496, y: 96, w: 1112, h: 1646 },
    rows: { x: 1516, y: 190, w: 1072, h: 1400 },
  },
  terminal: {
    width: 2620,
    height: 1740,
    inbox: { x: 1443, y: 74, w: 1108, h: 1479 },
    rows: { x: 1466, y: 162, w: 1064, h: 1391 },
  },
  desktop: {
    width: 2620,
    height: 1758,
    inbox: { x: 1300, y: 115, w: 1300, h: 1635 },
    rows: { x: 1323, y: 156, w: 1205, h: 1590 },
  },
  codex: {
    width: 2620,
    height: 1760,
    inbox: { x: 1300, y: 115, w: 1300, h: 1635 },
    rows: { x: 1315, y: 148, w: 1246, h: 1600 },
  },
}

/** A window's corner radius in a take's clip, in pixels. Outside it the clip holds the VM's desktop. */
export const WINDOW_CORNER = 32

/** A recorded take's clip in public/, which cut.py writes. */
export const takeClip = (take: string) => `launch/takes/${take}.mp4`

/** Beats 1 to 6: the drawn thread, which src/thread.ts holds. */
export type ThreadBeat = { kind: 'thread'; id: ThreadBeatId; number: number; length: number; caption: string }
export type ThreadBeatId = 'starts-simple' | 'replies-pile-up' | 'buried' | 'never-said' | 'by-hand' | 'again'

/** A beat that shows one app across the whole frame. */
export type SoloBeat = {
  kind: 'solo'
  id: string
  number: number
  look: Look
  length: number
  caption: string
  states: State[]
  /** Recorded footage, which replaces the states' placeholders. The states then name the clicks. */
  footage?: Segment[]
  /** Where the pointer rests before its first click, in VM screen points. */
  pointerFrom: Point
  /** Camera moves on the footage. Before the first, and between moves, the camera holds on the last framing. */
  camera?: CameraMove[]
  /** Beat 7 only: how the inbox is shown the first time. */
  introduction?: Introduction
}

/**
 * The inbox's first appearance. The docked pane slides in and is named, the question's row lands in it, the
 * question is marked in the reply, then the mark moves to its row, and the camera pushes in on the pane. Rects are in the take's clip
 * pixels, read from its frames.
 */
export type Introduction = {
  pane: Rect
  /** When the pane slides in. */
  paneAt: number
  /** The question's paragraph in the reply, marked once it stops scrolling. */
  asked: Rect
  askedAt: number
  /** The question's row in the inbox, and when the mark reaches it. */
  row: Rect
  rowAt: number
}

/** Beat 12: the three apps side by side, each click on the same frame in all three. */
export type SideBySideBeat = {
  kind: 'side-by-side'
  id: string
  number: number
  length: number
  caption: string
  /** When the caption appears: once the last click has settled. */
  captionFrom: number
  /** When the first column starts to push in from its whole window to its inbox. */
  pushInAt: number
  pushInLength: number
  /**
   * When the three columns have arrived in their places, in seconds into the beat. They come in from the right side by
   * side, right behind beat 11's window as it leaves to the left. They land on a beat of the music.
   */
  landAt: number
  /** How far apart, left to right, the columns start to push in. */
  stagger: number
  states: Record<ColumnLook, State[]>
  /** Each app's recorded take of this beat, which replaces its stills. drive.py records it on these states' times. */
  takes?: Record<ColumnLook, string>
  /** Where each app's pointer rests before its first click, in VM screen points. */
  pointerFrom: Record<ColumnLook, Point>
}

export type EndCard = { kind: 'end'; id: string; number: number; length: number }

export type Beat = ThreadBeat | SoloBeat | SideBySideBeat | EndCard

/** A beat and where it starts in the video, in seconds. */
export type Placed = Beat & { start: number }

/**
 * The lines of text in each app's column as beat 12 ends, left to right: the span they cover across the frame, and the
 * height of each line, in pixels. Measured from the footage's frame at 80.3 s. Each of the end card's streams leaves
 * one of these lines.
 */
export const ROW_LINES: RowLines = [
  { from: 90, to: 531, ys: [239, 262, 309, 333, 380, 404, 568, 639, 757] },
  { from: 704, to: 1104, ys: [232, 273, 315, 451, 490, 532, 587, 611, 653] },
  { from: 1350, to: 1713, ys: [223, 260, 298, 421, 460, 504, 547, 570, 608] },
]

/**
 * The music, made in Suno, about 123 BPM. It starts `startsAt` seconds into the video, from `trimBefore` seconds into
 * the track. Its strong hits then land at 0.6 s, as the opening picture leaves, and at 4.45 s, as the agent
 * replies. Its full groove comes in at 31 s, as the inbox first appears, and it comes back from its breakdown at 62.2 s,
 * as beat 11's camera lands on the Status. Beat 11 is three 4-beat bars long, so beat 12 pushes in on a bar too. It fades
 * out over the video's last `fadeOut` seconds.
 */
export const MUSIC: MusicCue = { src: 'music/focus-flow.mp3', startsAt: 0, trimBefore: 0.4, fadeOut: 4 }

/**
 * The opening picture leaves on the music's first strong hit. The drawn thread rises in as it goes, then beat 1's caption,
 * in seconds.
 */
export const OPENING = { leavesAt: 0.6, leaves: 0.45, threadAt: 0.8, captionAt: 1.2 }

/** The beats of one variant, each placed after the one before. */
export function timeline(_variant: Variant): Placed[] {
  return place(beats())
}

const thread = (number: number, id: ThreadBeatId, length: number, caption: string): ThreadBeat => ({
  kind: 'thread',
  id,
  number,
  length,
  caption,
})

/** One 4-beat bar of the music, in seconds. */
const BAR = 1.951

/**
 * Beats 7 to 11 are five takes of one real Claude Code session in Herdr, in a sample project, an agent you wear in AR
 * glasses. Each click's time and point are the ones act.py logged as it clicked in the take, and `settle` is how long
 * before the click it moved the VM's pointer onto the target. The recording leaves out the VM's pointer, so the video
 * draws one.
 */
function beats(): Beat[] {
  const asked = 'Keep the old onTap name as an alias for one release?'
  const pinned = 'Should glances follow my head, or stay pinned where I leave them?'
  /** Where the pointer rests in beats 7 and 8: on the reply, inside the close-up on the inbox. */
  const reply: Point = [470, 330]
  return [
    thread(1, 'starts-simple', 6.5, 'A chat session starts simple enough.'),
    thread(2, 'replies-pile-up', 5.5, 'Then things begin to pile up.'),
    thread(3, 'buried', 5, 'Questions and ideas get buried.'),
    thread(4, 'never-said', 4, "Some aren't even surfaced."),
    thread(5, 'by-hand', 6, 'You diligently respond, point by point.'),
    thread(6, 'again', 4, 'Again, and again...'),
    {
      kind: 'solo',
      id: 'question-arrives',
      number: 7,
      look: 'herdr',
      length: 5.5,
      caption: 'Inbox gives the agent one place to ask you.',
      footage: [{ at: 0, take: 'question', from: 7.23 }],
      pointerFrom: reply,
      camera: [{ at: 3.9, length: 1, to: INBOX_CLOSE_UP }],
      introduction: {
        pane: WINDOWS.herdr.inbox,
        paneAt: 0.6,
        asked: { x: 415, y: 1272, w: 1062, h: 92 },
        askedAt: 2.8,
        row: { x: 1520, y: 356, w: 1062, h: 58 },
        rowAt: 3.7,
      },
      states: [
        { at: 0, label: 'Claude finishes the rename', pane: `Asks: "${pinned}"` },
        { at: 2.5, label: 'The reply ends by asking whether to keep the onTap alias' },
        { at: 3.6, label: 'The line above the prompt reads "Asks 2"', pane: `A new row arrives: "${asked}"` },
      ],
    },
    {
      kind: 'solo',
      id: 'one-click',
      number: 8,
      look: 'herdr',
      length: 8,
      caption: 'The agent anticipates your answers, as it should.',
      footage: [
        { at: 0, take: 'answer', from: 1.72 },
        { at: 3.45, take: 'answer', from: 5.86 },
        { at: 5.8, take: 'answer', from: 11.75 },
      ],
      pointerFrom: reply,
      camera: [{ at: 4.9, length: 0.8, from: INBOX_CLOSE_UP, to: MIDDLE }],
      states: [
        { at: 0, label: 'Asks, with two questions' },
        { at: 2.4, click: [740, 176], settle: 1.08, label: `"${asked}" opens with its answers` },
        {
          at: 4.4,
          click: [789, 201],
          settle: 1.03,
          label: 'The row reads Remove it now, with Undo, and Claude removes the alias',
        },
        { at: 7.95, move: [732, 112], label: 'The pointer goes to Finds' },
      ],
    },
    {
      kind: 'solo',
      id: 'findings',
      number: 9,
      look: 'herdr',
      length: 8.5,
      caption: 'Your agent has somewhere it can surface issues and opportunities, with next steps.',
      footage: [
        { at: 0, take: 'findings', from: 2.83 },
        { at: 2.5, take: 'findings', from: 6.72 },
        { at: 4.8, take: 'findings', from: 13.0 },
        { at: 6.3, take: 'findings', from: 30.9 },
      ],
      pointerFrom: [732, 112],
      camera: [{ at: 0, length: 0.5, from: MIDDLE, to: MIDDLE }],
      states: [
        { at: 0, label: 'Asks, after the answer' },
        {
          at: 0.8,
          click: [732, 112],
          settle: 0.75,
          label: 'Finds: the issue "Dwell timer never resets when gaze leaves a glance" is open',
        },
        {
          at: 3.7,
          click: [635, 316],
          settle: 1.03,
          label:
            'Fix hands the issue to Claude, and the opportunity "Per-frame sort recomputes distances inside the comparator" opens',
        },
        { at: 7.4, click: [677, 112], settle: 1.03, label: `Back on Asks, with "${pinned}" open` },
      ],
    },
    {
      kind: 'solo',
      id: 'answer-in-chat',
      number: 10,
      look: 'herdr',
      length: 6.5,
      caption: "Your agent keeps track of what's been completed so it doesn't hang around.",
      footage: [
        { at: 0, take: 'chat', from: 2.66 },
        { at: 2.9, take: 'chat', from: 6 },
        { at: 3.55, take: 'chat', from: 8.1 },
        { at: 5.1, take: 'chat', from: 13.05 },
      ],
      pointerFrom: [677, 112],
      camera: [
        { at: 0.05, length: 0.55, from: MIDDLE, to: BOTTOM },
        { at: 3.2, length: 0.8, from: BOTTOM, to: MIDDLE },
      ],
      states: [
        { at: 0, label: 'The prompt', pane: `"${pinned}" open` },
        { at: 0.85, click: [440, 621], settle: 0.1, label: 'A click in the prompt' },
        { at: 1.8, label: 'You type your answer at the prompt' },
        { at: 3.16, label: 'You send it' },
        { at: 3.8, move: [720, 480], label: 'The pointer comes back to the inbox', pane: `"${pinned}" open` },
        { at: 4.03, label: 'Claude closes the row with your answer', pane: '✓ and your answer' },
        { at: 5.73, label: 'The row leaves', pane: 'No open questions' },
        { at: 6.45, move: [623, 112], label: 'The pointer goes to Status' },
      ],
    },
    {
      kind: 'solo',
      id: 'status',
      number: 11,
      look: 'herdr',
      length: 3 * BAR,
      caption: 'Status gives you a higher-level view, with goals and milestones that keep you and your agents focused.',
      footage: [{ at: 0, take: 'status', from: 4.36 }],
      pointerFrom: [623, 112],
      camera: [
        { at: 1.3, length: 1.4, from: MIDDLE, to: STATUS },
        { at: 3 * BAR - 1, length: 1, from: STATUS },
      ],
      states: [
        { at: 0, label: 'Asks, with one question' },
        {
          at: 0.75,
          click: [623, 112],
          settle: 0.7,
          label: 'Status: the goal, a step done, one in progress, and the question that holds it up',
        },
        { at: 2.82, move: [520, 300], label: 'The pointer leaves the Status' },
      ],
    },
    sideBySide(),
    { kind: 'end', id: 'end-card', number: 13, length: 6 },
  ]
}

/**
 * Framings of Herdr's takes, in clip pixels, each the shape of the picture above the caption band. The close-up holds
 * the inbox and the reply's right edge. MIDDLE holds the tabs, the rows and the reply beside them, and BOTTOM the prompt
 * and the end of the reply. STATUS runs from the tabs to the finished work.
 */
const INBOX_CLOSE_UP: Rect = { x: 700, y: 90, w: 1920, h: 838 }
const MIDDLE: Rect = { x: 0, y: 150, w: 2620, h: 1144 }
const BOTTOM: Rect = { x: 0, y: 596, w: 2620, h: 1144 }
const STATUS: Rect = { x: 558, y: 150, w: 2062, h: 900 }

/** The captions of one variant, in seconds into the video. `launch-captions-off` has none. */
function captionsOf(variant: Variant, placed: Placed[]): CaptionSpan[] {
  if (variant === 'launch-captions-off') return []
  return placed.flatMap(beat => {
    const label = `beat ${beat.number}`
    const captionFrom = beat.number === 1 ? OPENING.captionAt : 0
    if (beat.kind === 'solo' || beat.kind === 'thread')
      return [{ label, text: beat.caption, from: beat.start + captionFrom, to: beat.start + beat.length }]
    if (beat.kind === 'side-by-side')
      return [{ label, text: beat.caption, from: beat.start + beat.captionFrom, to: beat.start + beat.length }]
    return []
  })
}

/** Each beat's states, with a prefix naming the app when the beat shows several. */
function stateLists(beat: Placed): [string, State[]][] {
  if (beat.kind === 'solo') return [['', beat.states]]
  if (beat.kind === 'side-by-side') return Object.entries(beat.states).map(([look, states]) => [`${look}: `, states])
  return []
}

/** States that start after their beat ends never reach the screen, such as a settle running past the side-by-side beat. */
function cutOff(placed: Placed[]): string[] {
  return placed.flatMap(beat =>
    stateLists(beat).flatMap(([prefix, states]) =>
      states
        .filter(s => s.at >= beat.length)
        .map(
          s =>
            `beat ${beat.number}, ${prefix}"${s.label}" at ${s.at.toFixed(2)} s is cut off: the beat ends at ${beat.length} s`,
        ),
    ),
  )
}

/** Stills at every state change and push-in, and at each caption's first and last moments. */
function marksOf(placed: Placed[], captions: CaptionSpan[]): Cut['marks'] {
  const marks: Cut['marks'] = []
  for (const beat of placed) {
    const lists =
      beat.kind === 'solo' ? [beat.states] : beat.kind === 'side-by-side' ? [beat.states.terminal] : [[{ at: 0 }]]
    for (const states of lists)
      for (const s of states.filter(s => s.at < beat.length))
        marks.push({ at: beat.start + s.at, name: `b${beat.number}-${'click' in s && s.click ? 'click' : 'state'}` })
  }
  for (const beat of placed)
    if (beat.kind === 'side-by-side') {
      marks.push({ at: beat.start + beat.pushInAt + beat.pushInLength / 2, name: `b${beat.number}-pushing-in` })
      marks.push({
        at: beat.start + beat.pushInAt + 2 * beat.stagger + beat.pushInLength,
        name: `b${beat.number}-pushed-in`,
      })
    }
  return [...marks, ...captionMarks(captions, FPS)]
}

export const VIDEO: VideoSpec = {
  id: 'launch',
  cuts: VARIANTS.map(variant => {
    const placed = timeline(variant)
    const captions = captionsOf(variant, placed)
    const stills = placed.flatMap(beat => stateLists(beat).flatMap(([, states]) => states.flatMap(s => s.still ?? [])))
    return {
      id: variant,
      width: WIDTH,
      height: HEIGHT,
      fps: FPS,
      frames: totalFrames(placed, FPS),
      captions,
      marks: marksOf(placed, captions),
      stills: [...new Set(stills)],
      notes: [...(captions.length === 0 ? ['captions hidden'] : []), ...cutOff(placed)],
    }
  }),
}
