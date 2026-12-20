import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { askStatus, parseStatus } from '../core/domain/status'
import { lookEnded, lookStarted, LOOK_MIN_MS, withChild } from '../core/domain/status-children'
import { GOAL_LEFT_MS } from '../core/domain/status-limits'
import { applyOps, applyStatus } from '../core/domain/status-ops'
import { statusRetry } from '../core/domain/status-retry'
import { opsOf, NO_ASKS, after, page } from './status-helpers'

test('NO CHANGE keeps the list, an answer with no operation cannot be read, and a mixed answer keeps its operations', () => {
  const last = after(null, 'NEW: working | Offline mode | sync queue built', 0)

  expect(applyStatus(last, parseStatus('NO CHANGE')!, 5, NO_ASKS)).toBe(last)
  expect(parseStatus('UNCHANGED')).toEqual({ kind: 'unchanged' })
  expect(parseStatus(null)).toBeNull()
  expect(parseStatus('')).toBeNull()
  expect(parseStatus('SET: s1 | finished | built')).toBeNull()
  expect(parseStatus('Here are the changes:\nNothing else.')).toBeNull()
  expect(
    opsOf('Here are the changes:\nSET: s1 | queued | next up\nSET: s1 | finished | built\nDONE: s2 | shipped'),
  ).toEqual([
    { kind: 'set', ref: 's1', status: 'queued', text: 'next up' },
    { kind: 'done', ref: 's2', text: 'shipped' },
  ])
})

test('a NEW that repeats the whole name of a subject finished since the last look reopens it, and a longer name or one finished before the look is new work', () => {
  const done = after(null, 'NEW: working | Retry button | built\nDONE: s1 | merged', 100)
  const reopened = after(done, 'NEW: working | retry button | fails on web', 200)

  expect(reopened.subjects).toEqual([
    expect.objectContaining({ id: 's1', status: 'working', text: 'fails on web', closedAt: null, changedAt: 200 }),
  ])
  const seen = after({ ...done, lastLookAt: 150 }, 'NEW: working | Retry button | fails on web', 200)
  expect(seen.subjects.map(s => `${s.id} ${s.status}`)).toEqual(['s1 done', 's2 working'])
  expect(after(done, 'NEW: working | Retry button release | planned', 200).subjects.map(s => s.id)).toEqual([
    's1',
    's2',
  ])
  const oneWord = after(null, 'NEW: working | Search | fast\nDONE: s1 | shipped', 100)
  expect(after(oneWord, 'NEW: working | Search filters | planned', 200).subjects.map(s => s.id)).toEqual(['s1', 's2'])
})

test('a NEW or a HEAD named only by a PR or issue number changes nothing, and a name that also names the work is kept', () => {
  const last = after(null, 'HEAD: Offline sync | Adding offline sync', 100)
  const o = after(
    last,
    'NEW: working | #3655 | fixes pushed\nNEW: working | PR3655 | review\nNEW: queued | issue 12 | -\nHEAD: PR #3655 | Fixing the PR\nNEW: working | 2.5 release | notes drafted\nNEW: working | 502 | gateway errors',
    200,
  )

  expect(o.subjects.map(s => s.name)).toEqual(['2.5 release', '502'])
  expect(o.head).toEqual(last.head)
})

test('reads each operation, tolerating bullets, and takes SET with done as DONE', () => {
  expect(
    opsOf(
      [
        '- NEW: working | Offline mode | sync queue built',
        '* SET: s2 | waits-on-other | needs a review',
        'SET: s3 | done | ships',
        'DONE: s4 | merged in',
        'DROP: s5 | not needed',
        'DROP: s6 | moved | INTO s1',
        'WAS: s1 | sync on launch',
        'LINK: c1 | Offline mode',
        'LINK: i3 | s1',
        'HEAD: Work offline | Letting the app work without a connection',
      ].join('\n'),
    ),
  ).toEqual([
    { kind: 'new', status: 'working', name: 'Offline mode', text: 'sync queue built' },
    { kind: 'set', ref: 's2', status: 'waits-on-other', text: 'needs a review' },
    { kind: 'done', ref: 's3', text: 'ships' },
    { kind: 'done', ref: 's4', text: 'merged in' },
    { kind: 'drop', ref: 's5', why: 'not needed', into: null },
    { kind: 'drop', ref: 's6', why: 'moved', into: 's1' },
    { kind: 'was', ref: 's1', text: 'sync on launch' },
    { kind: 'link', ref: 'c1', subject: 'Offline mode' },
    { kind: 'link', ref: 'i3', subject: 's1' },
    { kind: 'head', title: 'Work offline', description: 'Letting the app work without a connection' },
  ])
  expect(opsOf('HEAD: Work offline')).toEqual([{ kind: 'head', title: 'Work offline', description: '' }])
  expect(opsOf('HEAD: Work offline |')).toEqual([{ kind: 'head', title: 'Work offline', description: '' }])
})

test('a GOAL line with ; in place of the | after its text is read as its text and milestones, and one whose parts are no milestones keeps its text', () => {
  const malformed = 'GOAL: Search under 100 ms in 3.1; working Index rebuilt: rebuild under way; queued Ranking tuned'

  expect(opsOf(`RETIRE: demo is off\n${malformed}`)).toEqual([
    { kind: 'retire', why: 'demo is off' },
    {
      kind: 'goal',
      text: 'Search under 100 ms in 3.1',
      milestones: [
        { status: 'working', name: 'Index rebuilt', text: 'rebuild under way' },
        { status: 'queued', name: 'Ranking tuned', text: '' },
      ],
    },
  ])
  expect(opsOf('GOAL: Notes; images and PDFs')).toEqual([
    { kind: 'goal', text: 'Notes; images and PDFs', milestones: [] },
  ])
  expect(
    opsOf('GOAL: Notes 2.5; working Sync fixed; blocked Widgets in; queued Store review; queued 2.5 live'),
  ).toEqual([
    {
      kind: 'goal',
      text: 'Notes 2.5; working Sync fixed; blocked Widgets in; queued Store review; queued 2.5 live',
      milestones: [],
    },
  ])
  expect(after(null, `NEW: working | Search index | rebuilding\n${malformed}`, 10).goal?.text).toBe(
    'Search under 100 ms in 3.1',
  )
})

test('code dates each change, and a NEW for an open subject changes that subject instead', () => {
  const one = after(
    null,
    'HEAD: Work offline | Letting the app work without a connection\nNEW: working | Offline mode | sync queue built',
    100,
  )
  const two = applyOps(one, opsOf('NEW: waits-on-other | offline mode | needs a sync review'), 200, NO_ASKS)

  expect(two.subjects).toHaveLength(1)
  expect(two.subjects[0]).toMatchObject({ status: 'waits-on-other', text: 'needs a sync review', changedAt: 200 })
  expect(two.head?.title).toBe('Work offline')
})

test('a LINK ties a running child or an open ask to a subject, even one the same answer adds, and an ask that is not open to none', () => {
  const withChildRunning = withChild(
    null,
    { ref: 't1', kind: 'subagent', name: 'Review sync', startedAt: 50, endedAt: null, lastActivityAt: 50 },
    50,
  )
  const linked = applyOps(
    withChildRunning,
    opsOf('LINK: c1 | Offline mode\nLINK: i1 | Offline mode\nLINK: i2 | s1\nNEW: working | Offline mode | in review'),
    100,
    new Set(['i1']),
  )

  expect(linked.children[0]?.subjectId).toBe('s1')
  expect(linked.askSubjects).toEqual({ i1: ['s1'] })
  expect(after(linked, 'NEW: queued | Docs | outline', 200).askSubjects).toEqual({})
})

test('a subject folded into another passes its linked asks to it', () => {
  const two = after(
    null,
    'NEW: working | Offline mode | queue built\nNEW: working | Sync retry | backoff drafted\nLINK: i1 | s2\nLINK: i2 | s1\nLINK: i2 | s2',
    100,
    new Set(['i1', 'i2']),
  )

  expect(after(two, 'DROP: s2 | part of offline | INTO s1', 200, new Set(['i1', 'i2'])).askSubjects).toEqual({
    i1: ['s1'],
    i2: ['s1'],
  })
})

test('a DONE may name a subject the same answer adds, even a name longer than the list keeps', () => {
  const name = 'Week start follows the locale in the date picker everywhere'
  const done = applyOps(
    null,
    opsOf(`NEW: working | ${name} | fixed\nDONE: ${name} | starts on the locale day`),
    100,
    NO_ASKS,
  )

  expect(done.subjects).toHaveLength(1)
  expect(done.subjects[0]).toMatchObject({ status: 'done', closedAt: 100 })
})

test('a NEW written as done adds the subject and closes it, alone or before its own DONE', () => {
  expect(opsOf('NEW: done | Footer typo | fixed in settings footer')).toEqual([
    { kind: 'new', status: 'working', name: 'Footer typo', text: 'fixed in settings footer' },
    { kind: 'done', ref: 'Footer typo', text: 'fixed in settings footer' },
  ])
  const answer = [
    'NEW: done | Footer typo | fixed in settings footer',
    'DONE: Footer typo | fixed',
    'NEW: working | Share sheet speed | loading attachments as they scroll',
  ].join('\n')
  const applied = applyOps(null, opsOf(answer), 100, NO_ASKS)

  expect(applied.subjects).toMatchObject([
    { name: 'Footer typo', status: 'done', closedAt: 100 },
    { name: 'Share sheet speed', status: 'working' },
  ])
})

test('a SERVES line places work the same answer started and finished under its milestone, and that work alone never closes the milestone or meets the goal', () => {
  const answer = [
    'GOAL: Notes support images and PDFs | done Images usable; working PDFs usable',
    'NEW: working | Image attachments | photos display inline',
    'SERVES: Image attachments | Images usable',
    'DONE: Image attachments | photos display inline',
    'NEW: working | PDF attachments | opening unfinished',
    'SERVES: PDF attachments | PDFs usable',
  ].join('\n')
  const applied = applyOps(null, opsOf(answer), 100, NO_ASKS)
  const running = after(
    null,
    'GOAL: Notes show images, documented | working Images usable; queued Docs written\nNEW: working | Image attachments | photos load\nSERVES: Image attachments | Images usable',
    100,
  )
  const sideFix = after(
    running,
    'DONE: Image attachments | photos display inline\nNEW: done | Docs typo | fixed\nSERVES: Docs typo | Docs written',
    200,
  )

  expect(applied.serves).toEqual({ s1: 'm1', s2: 'm2' })
  expect(sideFix.serves.s2).toBe('m2')
  expect(sideFix.milestones.map(m => [m.name, m.status])).toEqual([
    ['Images usable', 'done'],
    ['Docs written', 'queued'],
  ])
  expect(sideFix.goal?.metAt).toBeNull()
})

test('a DROP INTO folds a subject into another, which names it, and a WAS keeps the replaced plan until the person has seen it', () => {
  const three = after(
    null,
    'NEW: working | Offline mode | queue built\nNEW: working | Sync retry | backoff drafted\nNEW: queued | Cache size | not started',
    100,
  )
  const folded = after(three, 'DROP: s2 | part of offline | INTO s1\nWAS: s1 | retry on its own', 200)
  const twice = after(folded, 'DROP: s3 | part of offline | INTO s1', 250)
  const finishedUnseen = after(twice, 'DONE: s1 | works offline', 300)
  const seen = lookEnded(lookStarted(twice, 260), 260 + LOOK_MIN_MS, 'all')
  const foldedAfterLook = after(
    after(seen, 'NEW: working | Retry limit | drafted', 300 + LOOK_MIN_MS),
    'DROP: s4 | part of offline | INTO s1',
    400 + LOOK_MIN_MS,
  )

  expect(folded.subjects.find(s => s.id === 's2')).toMatchObject({ status: 'dropped', into: 's1', closedAt: 200 })
  expect(folded.subjects.find(s => s.id === 's1')).toMatchObject({ merged: 'Sync retry', was: 'retry on its own' })
  expect(twice.subjects.find(s => s.id === 's1')?.merged).toBe('Sync retry, Cache size')
  expect(finishedUnseen.subjects[0]).toMatchObject({
    status: 'done',
    merged: 'Sync retry, Cache size',
    was: 'retry on its own',
  })
  expect(after(seen, 'SET: s1 | waits-on-other | waits on review', 300 + LOOK_MIN_MS).subjects[0]).toMatchObject({
    merged: null,
    was: null,
  })
  expect(foldedAfterLook.subjects[0]).toMatchObject({ merged: 'Retry limit', was: null })
})

test('a trailing period is not part of a word, so a SET that adds one rewords and a NEW that names a subject with one changes it', () => {
  const one = after(null, 'NEW: working | Login form | tests pass', 1000)
  const named = after(one, 'NEW: waits-on-other | Login form. | needs a review', 3000)

  expect(after(one, 'SET: s1 | working | tests pass.', 3000).subjects[0]).toMatchObject({
    text: 'tests pass',
    changedAt: 1000,
  })
  expect(named.subjects).toHaveLength(1)
  expect(named.subjects[0]).toMatchObject({ status: 'waits-on-other', changedAt: 3000 })
  expect(after(one, 'SET: s1 | working | tests pass on 1.4.2', 3000).subjects[0]!.text).toBe('tests pass on 1.4.2')
})

test('a SET, a DONE or another DROP takes a folded subject out of its target, and a DONE on a done subject changes nothing', () => {
  const two = after(null, 'NEW: working | Login form | drafted\nNEW: working | Auth flow | drafted', 100)
  const reopened = after(after(two, 'DROP: s1 | part of auth | INTO s2', 200), 'SET: s1 | working | split out', 300)
  const done = after(two, 'DONE: s1 | shipped', 200)
  const seen = lookEnded(lookStarted(done, 300), 300 + LOOK_MIN_MS, 'all')
  const folded = after(two, 'DROP: s1 | part of auth | INTO s2', 200)

  expect(reopened.subjects[0]).toMatchObject({ status: 'working', closedAt: null, into: null })
  expect(reopened.subjects[1]!.merged).toBeNull()
  expect(after(folded, 'DONE: s1 | shipped', 300).subjects[1]!.merged).toBeNull()
  expect(page(reopened, 400).rows.flatMap(r => (r.kind === 'subject' ? [r.name] : []))).toContain('Login form')
  expect(after(seen, 'DONE: s1 | shipped', 1000 + LOOK_MIN_MS).subjects[0]).toMatchObject({
    closedAt: 200,
    changedAt: 200,
  })
  expect(after(folded, 'DONE: s1 | shipped', 300).subjects[0]).toMatchObject({ status: 'done', into: null })

  const three = after(folded, 'NEW: working | Session store | drafted', 250)
  const refolded = after(three, 'DROP: s1 | part of sessions | INTO s3', 300)
  const dropped = after(refolded, 'DROP: s1 | not needed', 400)

  expect(refolded.subjects.map(s => s.merged)).toEqual([null, null, 'Login form'])
  expect(refolded.subjects[0]!.into).toBe('s3')
  expect(dropped.subjects.map(s => s.merged)).toEqual([null, null, null])
  expect(dropped.subjects[0]).toMatchObject({ status: 'dropped', into: null })
})

test('lines the answer takes back are left out: a NO CHANGE cancels the lines before it, and the last line for a subject counts', () => {
  expect(parseStatus('SET: s1 | working | merged\nWait, nothing changed.\nNO CHANGE')).toEqual({ kind: 'unchanged' })
  expect(opsOf('SET: s1 | working | merged\nNO CHANGE\nDONE: s2 | shipped')).toEqual([
    { kind: 'done', ref: 's2', text: 'shipped' },
  ])
  expect(
    opsOf('SET: s1 | waits-on-other | merged\nWait: it is finished.\nDONE: s1 | shipped\nWAS: s1 | was waiting'),
  ).toEqual([
    { kind: 'done', ref: 's1', text: 'shipped' },
    { kind: 'was', ref: 's1', text: 'was waiting' },
  ])
  expect(
    opsOf('NEW: working | Search | built\nDONE: Search | shipped\nDONE: s2 | one\nSET: s3 | queued | next'),
  ).toHaveLength(4)
  expect(parseStatus('DONE: s2 | merged\nNO CHANGE\nNO CHANGE')).toEqual({ kind: 'unchanged' })
})

test('a SET or NEW whose status is a close form of waits-on-other is read as it', () => {
  expect(
    opsOf(
      'SET: s1 | waiting-on-other | PR merged\nNEW: Waiting on other | Review | sent\nSET: s2 | waits_on_others | x',
    ),
  ).toEqual([
    { kind: 'set', ref: 's1', status: 'waits-on-other', text: 'PR merged' },
    { kind: 'new', status: 'waits-on-other', name: 'Review', text: 'sent' },
    { kind: 'set', ref: 's2', status: 'waits-on-other', text: 'x' },
  ])
  expect(parseStatus('SET: s1 | waiting-on-you | PR merged')).toBeNull()
})

test('a draft line with a placeholder name or text is not an operation, so the line it would replace stands', () => {
  expect(
    opsOf(
      'NEW: working | Press gap | fix built\nDONE: Press gap | placeholder\nSET: s1 | waits-on-other | PR open\nSET: s1 | waiting on other | placeholder\nNEW: working | Placeholder | x\nNEW: working | Scope | placeholder\nDONE: s3 | placeholder replaces the demo',
    ),
  ).toEqual([
    { kind: 'new', status: 'working', name: 'Press gap', text: 'fix built' },
    { kind: 'set', ref: 's1', status: 'waits-on-other', text: 'PR open' },
    { kind: 'done', ref: 's3', text: 'placeholder replaces the demo' },
  ])
})

test('a NEW for follow-up work does not reopen a subject the same answer closed', () => {
  const start = after(null, 'NEW: working | Login page | being built', 100)

  expect(after(start, 'DONE: s1 | works\nNEW: working | Login page tests | being written', 200).subjects).toEqual([
    expect.objectContaining({ id: 's1', name: 'Login page', status: 'done', text: 'works' }),
    expect.objectContaining({ id: 's2', name: 'Login page tests', status: 'working' }),
  ])
  const folded = after(
    after(start, 'NEW: working | Index | built', 150),
    'DROP: s1 | folded into index | INTO s2\nNEW: working | Login page polish | spacing',
    200,
  )
  expect(folded.subjects.map(s => `${s.id} ${s.status}`)).toEqual(['s1 dropped', 's2 working', 's3 working'])
})

test('NO CHANGE prunes closed ask links from askSubjects', () => {
  const asks = new Set(['i1'])
  const linked = after(null, 'NEW: working | Login | waiting on choice\nLINK: i1 | s1', 100, asks)
  expect(linked.askSubjects).toEqual({ i1: ['s1'] })
  const unchanged = applyStatus(linked, parseStatus('NO CHANGE')!, 200, NO_ASKS)
  expect(unchanged?.askSubjects).toEqual({})
})

test('a same-answer LINK holds a milestone open against GOAL or RETIRE in the same answer', () => {
  const withGoal = after(
    null,
    'NEW: working | Import | CSV works\nGOAL: Import ready | done Import works; working Error messages',
    20,
  )
  const readyToClose = after(withGoal, 'SERVES: s1 | m2', 25)
  const asks = new Set(['i1'])
  const nextGoal =
    'NEW: working | Share extension | building\nGOAL: Notes 2.6 on TestFlight | working Share extension in; queued 2.6 beta up'
  const at = 25 + GOAL_LEFT_MS
  const heldByNewLink = after(readyToClose, `DONE: s1 | fixed\nLINK: i1 | m2\n${nextGoal}`, at, asks)
  const retiredByNewLink = after(readyToClose, 'DONE: s1 | fixed\nLINK: i1 | m2\nRETIRE: shipped', at, asks)

  expect(heldByNewLink.goal?.text).toBe('Import ready')
  expect(heldByNewLink.goalRefused).toEqual({ line: 'goal', why: 'moved' })
  expect(heldByNewLink.milestones.find(m => m.id === 'm2')?.status).toBe('working')
  expect(retiredByNewLink.goal?.text).toBe('Import ready')
  expect(retiredByNewLink.goalRefused).toEqual({ line: 'retire', why: 'moved' })
})

test('an isGoalWithoutWork retry drops the first answer’s refused GOAL line from ops and merged text', async () => {
  const input = { last: null, asks: [], tasks: [], now: 1000 }
  const firstText = 'HEAD: Work | Building it\nGOAL: Old goal | working A; queued B'
  const runRetry = async (secondText: string) => {
    const calls = [firstText, secondText]
    let n = 0
    return askStatus(async () => ({ text: calls[n++] ?? null }), statusRetry(input, '<prompt>', 'reply'))
  }

  const openNoGoal = await runRetry('NEW: working | Auth | adding login')
  const openApplied = applyStatus(null, openNoGoal.answer!, 1000, NO_ASKS)
  expect(openApplied?.goal).toBeNull()
  expect(openApplied?.goalRefused).toBeNull()
  expect(parseStatus(openNoGoal.text)).toEqual(openNoGoal.answer)

  const openRevised = await runRetry(
    'NEW: working | Auth | adding login\nGOAL: Auth ready | working Auth built; queued Docs',
  )
  const revisedApplied = applyStatus(null, openRevised.answer!, 1000, NO_ASKS)
  expect(revisedApplied?.goal?.text).toBe('Auth ready')
  expect(revisedApplied?.goalRefused).toBeNull()
  expect(parseStatus(openRevised.text)).toEqual(openRevised.answer)

  const finishedNoGoal = await runRetry('NEW: working | Auth | added login\nDONE: Auth | shipped')
  const finishedApplied = applyStatus(null, finishedNoGoal.answer!, 1000, NO_ASKS)
  expect(finishedApplied?.goal).toBeNull()
  expect(finishedApplied?.goalRefused).toBeNull()
  expect(parseStatus(finishedNoGoal.text)).toEqual(finishedNoGoal.answer)
})
