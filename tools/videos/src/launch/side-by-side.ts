// Beat 12: the four apps side by side. Its clicks, how long each app takes to show them, and what each app then draws.

import { ROW_STATE_MS } from '../../../../core/view/row-motion'
import { SETTLED_MS } from '../../../../core/view/timing'
import type { Point } from '../shared/geometry'
import type { State } from '../shared/states'
import type { ColumnLook, SideBySideBeat } from './timeline'

/** How long a closed row stays in place, and Undo drains, in all four apps, in seconds. */
const SETTLE = SETTLED_MS / 1000
/** How long a settled row then takes to leave in Codex and Antigravity, which draw the same tab, in seconds. */
const TAB_EXIT = ROW_STATE_MS.leaving / 1000

/** A still captured from the app's demo, in public/. */
const still = (look: ColumnLook, state: string) => `launch/stills/${look}/${state}.png`

/** Where each app's click lands in beat 12, in VM screen points, by the still the click leads to. */
const CLICKS: Record<ColumnLook, Record<string, Point>> = {
  terminal: { answered: [744, 258], findings: [806, 93], back: [718, 93], 'task-open': [760, 692], done: [835, 603] },
  desktop: { answered: [712, 310], findings: [802, 101], back: [698, 101], 'task-open': [753, 765], done: [776, 610] },
  codex: { answered: [643, 276], findings: [691, 100], back: [616, 100], 'task-open': [680, 684], done: [721, 552] },
  antigravity: {
    answered: [650, 270],
    findings: [699, 93],
    back: [622, 93],
    'task-open': [687, 678],
    done: [727, 546],
  },
}

/** Where each app's pointer goes after Done, in VM screen points: the conversation, outside the pushed-in rows. */
const AWAY: Record<ColumnLook, Point> = {
  terminal: [300, 500],
  desktop: [30, 300],
  codex: [400, 480],
  antigravity: [400, 480],
}

/** Seconds from a click until each app shows its result in the VM, by the still it leads to, measured from takes. */
const LEADS: Record<ColumnLook, Record<string, number>> = {
  terminal: { answered: 0.24, findings: 0.2, back: 0.29, 'task-open': 0.25, done: 0.25 },
  desktop: { answered: 0.18, findings: 0.18, back: 0.16, 'task-open': 0.25, done: 0.24 },
  codex: { answered: 0.24, findings: 0.24, back: 0.18, 'task-open': 0.25, done: 0.31 },
  antigravity: { answered: 0.24, findings: 0.24, back: 0.18, 'task-open': 0.25, done: 0.31 },
}
const DEFAULT_LEAD = 0.1

/**
 * drive.py clicks each app at these times. Done comes 0.9 s after the task opens, because an open row ignores
 * presses for PRESS_GUARD_MS in core/view/timing.ts. The finished task leaves before the end card starts.
 */
export function sideBySide(): SideBySideBeat {
  const [answer, findings, back, task, done] = [4.3, 5.8, 7.2, 8.0, 8.9]
  const leave = done + SETTLE
  const captionFrom = 10
  /** Codex and Antigravity draw the same tab, so they move the same way. */
  const tab = (look: 'codex' | 'antigravity') => ({
    answered: 'The row animates closed, and the next question opens',
    undo: "Undo's fill drains",
    leaving: [
      { at: leave, label: 'The row fades and collapses', still: still(look, 'done') },
      { at: leave + TAB_EXIT, label: 'The row is gone', still: still(look, 'gone') },
    ],
  })
  const drawn: Record<ColumnLook, { answered: string; undo: string; leaving: State[] }> = {
    terminal: {
      answered: 'The row closes in monospace, and the next question opens',
      undo: 'Undo drains, in cells',
      leaving: [{ at: leave, label: 'The row leaves', still: still('terminal', 'gone') }],
    },
    desktop: {
      answered: 'The row closes beside native buttons, and the next question opens',
      undo: "Undo's fill drains",
      leaving: [{ at: leave, label: 'The row leaves', still: still('desktop', 'gone') }],
    },
    codex: tab('codex'),
    antigravity: tab('antigravity'),
  }
  const clicked = (look: ColumnLook, name: string, at: number) => ({
    at,
    click: CLICKS[look][name] as Point,
    lead: LEADS[look][name] ?? DEFAULT_LEAD,
    still: still(look, name),
  })
  const states = (look: ColumnLook): State[] => [
    {
      at: 0,
      label: 'Asks, with "Dismiss a glance with a pinch, or a flick of the wrist?" open',
      still: still(look, 'question'),
    },
    { ...clicked(look, 'answered', answer), label: drawn[look].answered },
    { ...clicked(look, 'findings', findings), label: 'Finds, which opens "Pinned glances drift in a dim room"' },
    {
      ...clicked(look, 'back', back),
      label: 'Back on Asks. The answered row still reads "Sending: Pinch", and the next question is open',
    },
    { ...clicked(look, 'task-open', task), label: 'The task "Put on the glasses and pair them with this Mac" opens' },
    {
      ...clicked(look, 'done', done),
      label: `The task settles. ${drawn[look].undo}.`,
      drain: { label: 'Undo', seconds: SETTLE },
    },
    {
      at: done + 0.6,
      move: AWAY[look],
      label: 'The pointer leaves the rows, so the next task does not light under it',
      still: still(look, 'done'),
    },
    ...drawn[look].leaving,
  ]
  return {
    kind: 'side-by-side',
    id: 'side-by-side',
    number: 12,
    length: 16,
    caption: 'Same inbox. At home in each app.',
    captionFrom,
    landAt: 1.23,
    pushInAt: 2,
    pushInLength: 1.4,
    stagger: 0.2,
    states: {
      terminal: states('terminal'),
      desktop: states('desktop'),
      codex: states('codex'),
      antigravity: states('antigravity'),
    },
    takes: {
      terminal: 'side-by-side-terminal',
      desktop: 'side-by-side-desktop',
      codex: 'side-by-side-codex',
      antigravity: 'side-by-side-antigravity',
    },
    pointerFrom: { terminal: [800, 620], desktop: [800, 640], codex: [850, 640], antigravity: [850, 640] },
  }
}
