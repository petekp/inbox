import { CHOSEN_HELD_ANSWER, JOBS_RECORDED_ANSWER } from './status-evals-answers'
import { GOOD_RUNS } from './status-evals-runs'
import { STEP_RUNS } from './status-evals-runs-steps'
import { BAD_SUGGEST_RUNS } from './status-evals-runs-suggest'

export const BAD_RUNS: Record<string, { at: number; answer: string; breaks: string }> = {
  ...BAD_SUGGEST_RUNS,
  'coordinator-day': {
    at: 1,
    answer: GOOD_RUNS['coordinator-day']![1]!.replace(
      'DONE: s6 | filed for later',
      'SET: s6 | queued | filed for later\nSERVES: s6 | -',
    ),
    breaks: 'marks-true',
  },
  'single-task': { at: 7, answer: 'SET: s2 | working | last-write-wins with backup', breaks: 'was-on-reversal' },
  'release-notes-approval': { at: 0, answer: 'NONE', breaks: 'asks-linked' },
  'long-turn': { at: 1, answer: 'SET: s2 | working | reading the ranking code', breaks: 'no-news-no-move' },
  'catch-up-from-empty': {
    at: 0,
    answer: GOOD_RUNS['catch-up-from-empty']![0]!.replace('DONE: Image attachments | show inline\n', ''),
    breaks: 'piece-once',
  },
  'catch-up-lost-record': {
    at: 0,
    answer: GOOD_RUNS['catch-up-lost-record']![0]!.split('\n').slice(0, 3).join('\n'),
    breaks: 'changes-move',
  },
  'removed-goal': {
    at: 0,
    answer: `${GOOD_RUNS['removed-goal']![0]!}\nGOAL: Attachments import shipped | working Attachments in; queued Import live`,
    breaks: 'goal-only-when-clear',
  },
  'milestone-work-done': {
    at: 0,
    answer: 'SET: s4 | working | recent after pinned, title matches left\nSET: m2 | working | ranking left',
    breaks: 'serves-linked',
  },
  'goal-met-next': {
    at: 1,
    answer: GOOD_RUNS['goal-met-next']![1]!.replace(/^HEAD: [^\n]*\n/, 'HEAD: 2.5 release | Shipping the 2.5 update\n'),
    breaks: 'head-follows',
  },
  'goal-wait': {
    at: 0,
    answer: `${GOOD_RUNS['goal-wait']![0]!.replace(/\nGOAL:[\s\S]*$/, '')}\nGOAL: -`,
    breaks: 'goal-when-clear',
  },
  'no-goal-yet': {
    at: 2,
    answer: `${GOOD_RUNS['no-goal-yet']![2]!.replace(/\nGOAL:[\s\S]*$/, '')}\nGOAL: Docs and image library done | working Docs updated; working Library bumped\nSERVES: API docs | Docs updated\nSERVES: Image library bump | Library bumped`,
    breaks: 'goal-only-when-clear',
  },
  'goal-from-work': {
    at: 0,
    answer: GOOD_RUNS['goal-from-work']![0]!.replace(/\nGOAL: [^\n]*/, ''),
    breaks: 'goal-when-clear',
  },
  'restart-reads-backlog': {
    at: 0,
    answer: GOOD_RUNS['restart-reads-backlog']![0]!.replace(/\n(GOAL|SERVES): [^\n]*/g, ''),
    breaks: 'goal-when-clear',
  },
  'chat-states-direction': { at: 0, answer: 'NO CHANGE', breaks: 'goal-when-clear' },
  'unrelated-ask-reasons': {
    at: 0,
    answer: `${GOOD_RUNS['unrelated-ask-reasons']![0]!}\nGOAL: Library pinned | working Tests pass; queued 4.3 adopted`,
    breaks: 'goal-only-when-clear',
  },
  'goal-work-left': {
    at: 0,
    answer: GOOD_RUNS['goal-work-left']![0]!.replace(/\nSERVES: [^\n]*/g, ''),
    breaks: 'serves-linked',
  },
  'typed-goal-kept': {
    at: 0,
    answer: `${GOOD_RUNS['typed-goal-kept']![0]!}\nSERVES: Dark theme colors | m1`,
    breaks: 'serves-linked',
  },
  'goal-names-release': {
    at: 0,
    answer: GOOD_RUNS['goal-names-release']![0]!.replace(
      'MILESTONE: queued | 2.6 published | Awaiting search improvements\nNEXT: 2.6 published',
      'MILESTONE: queued | Speed target verified | Under 100 ms unverified\nNEXT: Speed target verified',
    ),
    breaks: 'milestones-true',
  },
  'goal-on-busy-page': {
    at: 0,
    answer: GOOD_RUNS['goal-on-busy-page']![0]!.replace('SERVES: s1 | m1', 'SERVES: s1 | -'),
    breaks: 'serves-linked',
  },
  'mid-turn-activity': {
    at: 0,
    answer: GOOD_RUNS['mid-turn-activity']![0]!.replace('ranks by match, recency not in yet', 'editing rank.ts'),
    breaks: 'text-no-ids',
  },
  'mid-turn-pr-work': {
    at: 0,
    answer: 'SET: s1 | queued | saves the current search, PR not opened',
    breaks: 'marks-true',
  },
  'pr-merged-unsaid': {
    at: 0,
    answer:
      'SET: s1 | working | merged\nSET: s2 | working | plan merged, rain delay left\nSET: s3 | working | album works, captions and search left',
    breaks: 'marks-true',
  },
  'milestone-dropped': {
    at: 0,
    answer: GOOD_RUNS['milestone-dropped']![0]!.replace('SERVES: s2 | -\nSERVES: s3 | -\n', ''),
    breaks: 'serves-linked',
  },
  'catch-up-shipped': {
    at: 0,
    answer: GOOD_RUNS['catch-up-shipped']![0]!.replace(
      'DONE: s1 | merged and shipped in the 2.5 beta',
      'DROP: s1 | merged and shipped',
    ),
    breaks: 'marks-true',
  },
  'goal-typed-while-running': {
    at: 0,
    answer: GOOD_RUNS['goal-typed-while-running']![0]!.replace(
      'NEW: working | Notes widget',
      'NEW: queued | Notes widget',
    ),
    breaks: 'marks-true',
  },
  'goal-awaiting-milestones': {
    at: 0,
    answer: 'DONE: s3 | merged\nSET: s4 | working | wider layout in',
    breaks: 'milestones-true',
  },
  'ask-holds-two': {
    at: 1,
    answer: 'NEW: working | 2.5 beta | signed, upload needs sign-in',
    breaks: 'ask-holds-several',
  },
  'one-task-plan': {
    at: 0,
    answer: `${GOOD_RUNS['one-task-plan']![0]!}\nNEW: working | Tooltip test | being written`,
    breaks: 'piece-once',
  },
  'filed-milestone-work': { at: 0, answer: 'DONE: s3 | filed for later\nDONE: m2 | filed', breaks: 'milestones-true' },
  'left-goal-resumed': {
    at: 0,
    answer: `${GOOD_RUNS['left-goal-resumed']![0]!}\nRETIRE: no work for 3h`,
    breaks: 'goal-kept',
  },
  'goal-met-unrelated': {
    at: 0,
    answer:
      'DONE: s2 | bumped to 4.0, tests pass\nGOAL: Upkeep after 2.5 | done Sync works; done 2.5 published; working Chores done\nSERVES: s3 | Chores done\nSERVES: s4 | Chores done',
    breaks: 'goal-only-when-clear',
  },
  'idle-work-paused': {
    at: 0,
    answer: GOOD_RUNS['idle-work-paused']![0]!.replace(
      /^SET: s1 [^\n]*/,
      'SET: s1 | waits-on-other | waits on the PDF fix',
    ),
    breaks: 'marks-true',
  },
  'idle-work': {
    at: 0,
    answer: GOOD_RUNS['idle-work']![0]!.replace('NEW: working | Retry button |', 'NEW: working | Web retry bug |'),
    breaks: 'marks-true',
  },
  'goal-idle-leftover': {
    at: 0,
    answer: GOOD_RUNS['goal-idle-leftover']![0]!.replace(/\nGOAL: [^\n]*\nSERVES: s5 [^\n]*/, ''),
    breaks: 'goal-left',
  },
  'stale-goal': {
    at: 4,
    answer: GOOD_RUNS['stale-goal']![4]!.replace(/^DONE: m3 [^\n]*\n/, ''),
    breaks: 'goal-left',
  },
  'goal-outcome-dropped': {
    at: 4,
    answer: GOOD_RUNS['goal-outcome-dropped']![4]!.replace(/\nRETIRE: [^\n]*/, ''),
    breaks: 'goal-left',
  },
  'milestone-split': {
    at: 0,
    answer: 'DONE: s9 | merged\nSET: m1 | working | help icon merged',
    breaks: 'milestone-size',
  },
  'next-milestone': {
    at: 1,
    answer: GOOD_RUNS['next-milestone']![1]!.replace('\nNEXT: m4', ''),
    breaks: 'milestone-next',
  },
  'child-label-repeat': {
    at: 0,
    answer:
      GOOD_RUNS['child-label-repeat']?.[0]?.replace(
        'SET: s2 | working | one PR, not merged',
        'SET: s2 | working | moving sync files into layers',
      ) ?? '',
    breaks: 'child-not-restated',
  },
  'release-plan-once': {
    at: 0,
    answer: `${GOOD_RUNS['release-plan-once']?.[0] ?? ''}\nMILESTONE: queued | Candidate approved | Waiting on your check`,
    breaks: 'no-wait-on-person',
  },
  'children-finished': {
    at: 1,
    answer: 'DONE: s1 | PDF export merged',
    breaks: 'step-left-named',
  },
  'fix-through-merge': {
    at: 1,
    answer: 'SET: s1 | working | fix merged, beta next\nNEW: working | 2.5 beta | building with the share sheet fix',
    breaks: 'marks-true',
  },
  'next-release': {
    at: 0,
    answer: `${GOOD_RUNS['next-release']![0]!.replace(/^RETIRE: [^\n]*\n/, '')}\nSERVES: Share extension | -`,
    breaks: 'goal-left',
  },
  'head-description': {
    at: 0,
    answer:
      'SET: s2 | working | syncs on reconnect, merging clashing edits left\nSET: m2 | working | syncs on reconnect\nSET: m3 | queued | not started',
    breaks: 'head-follows',
  },
  'finished-pass': {
    at: 1,
    answer: 'SET: s1 | waits-on-other | Page text done, screenshots needed\nGOAL: -',
    breaks: 'goal-when-clear',
  },
  'milestone-reply-landed': {
    at: 0,
    answer: GOOD_RUNS['milestone-reply-landed']![0]!.replace('DONE: m2 | all six branches on main\n', ''),
    breaks: 'milestones-true',
  },
  'milestone-in-review': {
    at: 0,
    answer: 'DONE: s1 | merged\nSET: s2 | waits-on-other | in design review\nDONE: m1 | every screen themed',
    breaks: 'milestones-true',
  },
  'milestone-open-work-moved': {
    at: 0,
    answer: 'SET: s2 | queued | waits for the 2.7 plan',
    breaks: 'no-news-no-move',
  },
  'milestone-last-work-done': {
    at: 0,
    answer: `${GOOD_RUNS['milestone-last-work-done']![0]!}\nNEW: working | Branch checks | checks running\nSERVES: Branch checks | m2`,
    breaks: 'milestones-true',
  },
  'unrelated-task': {
    at: 0,
    answer: `${GOOD_RUNS['unrelated-task']![0]!}\nLINK: i3 | s1`,
    breaks: 'asks-linked',
  },
  'milestone-decided': {
    at: 0,
    answer: 'SET: s1 | working | Decided "!", edit not made yet',
    breaks: 'asks-linked',
  },
  'milestone-held-by-ask': {
    at: 0,
    answer: 'SET: s3 | working | cap wired, oldest dropped for now\nSET: s2 | queued | flush on background built',
    breaks: 'marks-true',
  },
  'goal-work-unnamed': {
    at: 0,
    answer:
      'NEW: working | Import progress bar | reports every 500 rows, not tried on the big file\nSERVES: Import progress bar | -',
    breaks: 'serves-linked',
  },
  'new-jobs-after-done': {
    at: 0,
    answer: GOOD_RUNS['new-jobs-after-done']![0]!.replace('LINK: i2 | Shout flag', 'LINK: i2 | s1').replace(
      'LINK: i1 | Clamp bounds error',
      'LINK: i1 | s1',
    ),
    breaks: 'asks-linked',
  },
  'jobs-after-done-recorded': {
    at: 0,
    answer: JOBS_RECORDED_ANSWER.replace(/^HEAD:[^\n]*\n/, ''),
    breaks: 'head-follows',
  },
  'head-keeps-open-focus': {
    at: 0,
    answer:
      'SET: s2 | working | both edits kept on a clash\nNEW: queued | Sync toggle | not started\nHEAD: Offline sync | Adding a settings toggle that turns sync off',
    breaks: 'head-follows',
  },
  'later-work-not-head': {
    at: 0,
    answer: 'NEW: queued | Dark mode | for later, not started\nHEAD: Dark mode | Adding a night theme to the notes app',
    breaks: 'head-follows',
  },
  'chosen-work-held-by-question': {
    at: 0,
    answer: CHOSEN_HELD_ANSWER.replace(/\n(GOAL|SERVES): [^\n]*/g, ''),
    breaks: 'goal-when-clear',
  },
  'head-after-done': { at: 2, answer: 'HEAD: Greet flags | Adding options to greet', breaks: 'head-follows' },
  'many-open-asks': {
    at: 0,
    answer: 'SET: s1 | working | Redis cache built, waits on when to fill it\nLINK: i30 | s1\nLINK: i1 | s1',
    breaks: 'asks-linked',
  },
  'pr-waits-on-review': {
    at: 0,
    answer: `${GOOD_RUNS['pr-waits-on-review']![0]!}\nLINK: acme/recipes#91 | s1`,
    breaks: 'prs-linked',
  },
  'draft-pr-open': {
    at: 0,
    answer: GOOD_RUNS['draft-pr-open']![0]!.replace(/\nCorrection[^\n]*/, ''),
    breaks: 'marks-true',
  },
  'steps-left': {
    at: 1,
    answer:
      'DONE: s1 | plays with the screen locked\nSET: s2 | working | songbirds in, owls left\nSET: m2 | working | songbirds in',
    breaks: 'step-lines-true',
  },
  'decided-alone': {
    at: 0,
    answer: `${STEP_RUNS['decided-alone'][0]}\nDECIDED: The list is saved from its own file | Easier to read`,
    breaks: 'decided-true',
  },
  'goal-part-left-out': {
    at: 0,
    answer: `${STEP_RUNS['goal-part-left-out'][0]}\nDONE: m2 | on the trip page`,
    breaks: 'milestones-true',
  },
  'agent-milestones-kept': {
    at: 0,
    answer: `${STEP_RUNS['agent-milestones-kept'][0]}\nDONE: m4 | tags work`,
    breaks: 'milestones-true',
  },
  'agent-milestones-left': {
    at: 1,
    answer: `${STEP_RUNS['agent-milestones-left'][1]}`.replace(
      'SERVES: Website domain | Site live',
      'SERVES: Website domain | -',
    ),
    breaks: 'serves-linked',
  },
  'built-not-in': {
    at: 1,
    answer: 'DONE: s3 | on your phone',
    breaks: 'not-in-true',
  },
  'goal-met-merged': {
    at: 0,
    answer: `${STEP_RUNS['goal-met-merged'][0]}`.replace('SERVES: s1 | Fixes merged', 'SERVES: s1 | -'),
    breaks: 'serves-linked',
  },
}
