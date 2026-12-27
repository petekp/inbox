import assert from 'node:assert/strict'
import { test } from 'node:test'
import { remoteRowDigest } from '../../core/remote/remote-commands'
import type { RemoteCommand } from '../../core/remote/remote-commands'
import { markArrived } from '../../core/runtime/remote-command-state'
import { pressFile } from '../../core/remote/herdr-press-file'
import { wakeAfterSettle } from '../../core/runtime/host-press'
import { checkKey } from '../../core/domain/prs'
import { pressRowId } from '../../core/view/pr-press'
import { sessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import { publishedText } from '../../core/remote/herdr-app'
import { readSession } from '../../core/remote/herdr-read'
import type { PrPress } from '../../core/view/pr-press'
import type { PrCheck, PrOrder, PrThread, PrView, Session } from '../../types'
import { BLOCKED_PR, FIX_REF } from '../../tests/session-helpers'
import { remoteCommandFixture as fixture } from './remote-commands-fixture'

for (const kind of ['copy', 'run'] as const) {
  test(`remote step commands ${kind === 'copy' ? 'refuse device-local effects' : 'hand run instructions to the agent'}`, async () => {
    const h = fixture()
    await h.host.update(s => ({
      ...s,
      ledger: {
        ...s.ledger,
        items: s.ledger.items.map(item =>
          item.id === 'i1'
            ? {
                ...item,
                helps:
                  kind === 'copy'
                    ? [{ kind: 'copy' as const, text: 'Fixture text', name: null }]
                    : [{ kind: 'run' as const, command: 'echo fixture', name: null }],
              }
            : item,
        ),
      },
    }))
    const row = sessionView(h.state(), await h.host.now(), h.host.settleWindowMs).needsYou.questions.find(
      row => row.id === 'i1',
    )!
    const command: RemoteCommand = {
      ...h.command(),
      press: { action: 'step' as const, id: 'i1', step: 0, label: row.steps[0]!.label },
    }
    assert.equal(pressFile(JSON.stringify(command)).ok, true)
    await h.run(command)
    assert.equal((await h.receipt(command.id))?.state, kind === 'copy' ? 'refused' : 'applied')
    assert.equal(h.delivered.length, 0)
    h.advance(SETTLED_MS)
    await wakeAfterSettle(h.host)
    assert.equal(h.delivered.length, kind === 'copy' ? 0 : 1)
    assert.deepEqual(h.performed, [])
  })
}

test('remote goal edits retain receipts, reject stale revisions and never send an agent message', async () => {
  const f = fixture()
  const original = f.state().ledger.overview!.goal!.text
  const edit: RemoteCommand = {
    ...f.command(),
    expected: await remoteRowDigest(f.state(), 'goal'),
    press: { action: 'type', id: 'goal', text: 'Ship the private Inbox clients' },
  }
  assert.equal(pressFile(JSON.stringify(edit)).ok, true)
  await f.run(edit)
  assert.equal(f.state().ledger.overview!.goal!.text, 'Ship the private Inbox clients')
  f.restart()
  await f.run(edit)
  assert.equal((await f.receipt(edit.id))?.state, 'applied')
  const stale: RemoteCommand = { ...f.command(), expected: edit.expected, press: { action: 'remove-goal', id: 'goal' } }
  await f.run(stale)
  assert.equal((await f.receipt(stale.id))?.state, 'stale')
  const remove: RemoteCommand = {
    ...f.command(),
    expected: await remoteRowDigest(f.state(), 'goal'),
    press: { action: 'remove-goal', id: 'goal' },
  }
  assert.equal(pressFile(JSON.stringify(remove)).ok, true)
  await f.run(remove)
  assert.equal(f.state().ledger.overview!.goal, null)
  const undo: RemoteCommand = {
    ...f.command(),
    expected: await remoteRowDigest(f.state(), 'goal'),
    press: { action: 'restore-goal', id: 'goal' },
  }
  await f.run(undo)
  assert.equal(f.state().ledger.overview!.goal!.text, 'Ship the private Inbox clients')
  assert.notEqual(f.state().ledger.overview!.goal!.text, original)
  assert.deepEqual(f.delivered, [])
})

test('remote PR re-runs refresh their checks and retain the outcome across restart', async () => {
  const f = fixture()
  const check = {
    name: 'e2e',
    workflow: 'CI',
    bucket: 'cancelled' as const,
    url: 'https://github.com/acme/app/actions/runs/77/job/9',
  }
  await f.host.update(s => ({
    ...s,
    ledger: { ...s.ledger, prs: [FIX_REF] },
    prViews: { ...s.prViews, views: { [FIX_REF]: { ...BLOCKED_PR, checks: [check] } } },
  }))
  const runs: string[][] = []
  f.host.gh = {
    ...f.host.gh,
    find: async () => 'gh',
    run: () => async args => {
      runs.push(args)
      return { exitCode: 0, stdout: '', stderr: '' }
    },
  }
  f.host.refreshPrs = async () => {
    const at = await f.host.now()
    await f.host.update(s => ({
      ...s,
      prViews: {
        ...s.prViews,
        views: {
          [FIX_REF]: {
            ...BLOCKED_PR,
            fetchedAt: at,
            checks: [{ ...check, bucket: runs.length ? 'pending' : 'cancelled' }],
          },
        },
      },
    }))
  }
  const press = { action: 'check-rerun' as const, ref: FIX_REF, check: checkKey(check) }
  const command: RemoteCommand = {
    ...f.command(),
    press,
    expected: await remoteRowDigest(f.state(), pressRowId(press)),
  }
  assert.equal(pressFile(JSON.stringify(command)).ok, true)
  const result = await f.run(command)
  assert.equal(result.error, null)
  assert.equal((await f.receipt(command.id))?.state, 'applied')
  assert.equal((await f.commands.read()).commands[command.id]?.row, pressRowId(press))
  assert.deepEqual(runs, [['run', 'rerun', '77', '--failed', '-R', 'acme/app']])
  f.restart()
  await f.run(command)
  assert.equal((await f.receipt(command.id))?.state, 'applied')
  assert.equal(runs.length, 1)
  assert.deepEqual(f.delivered, [])
})

test('a completed command with an interrupted send is uncertain after restart and never resent', async () => {
  const f = fixture(() => false)
  const done = { ...f.command(), press: { action: 'done' as const, id: 'i1' } }
  await f.run(done)
  f.advance(f.host.settleWindowMs + 1)
  let release = () => {}
  const sending = new Promise<void>(resolve => {
    release = resolve
  })
  let notify = () => {}
  const sent = new Promise<void>(resolve => {
    notify = resolve
  })
  const running = wakeAfterSettle({
    ...f.host,
    deliver: async () => {
      notify()
      await sending
      return { state: 'unconfirmed', reason: 'interrupted' }
    },
  })
  await sent
  f.restart()
  await wakeAfterSettle(f.host)
  const recovered = f.state()
  const receipt = await f.receipt(done.id)
  const logged = (await f.commands.read()).commands[done.id]
  release()
  await running
  assert.equal(recovered.sent.find(x => x.commandIds?.includes(done.id))?.phase, 'uncertain')
  assert.equal(recovered.lastActions.i1?.delivery?.state, 'unconfirmed')
  assert.equal(receipt?.state, 'uncertain')
  assert.equal(logged?.state, 'uncertain')
  assert.ok(receipt?.deliveryId)
  await markArrived(f.commands, receipt.deliveryId)
  assert.equal((await f.receipt(done.id))?.delivered, true)
  assert.deepEqual(f.delivered, [])
})

test('a deferred Done that cannot confirm its saved attempt reopens the task without sending', async () => {
  const f = fixture()
  const done = { ...f.command(), press: { action: 'done' as const, id: 'i1' } }
  await f.run(done)
  assert.equal((await f.receipt(done.id))?.pendingDelivery, true)
  f.advance(f.host.settleWindowMs + 1)
  const unreadable = {
    ...f.host,
    readDurable: async () => {
      throw new Error('store unavailable')
    },
  }
  await wakeAfterSettle(unreadable)
  f.restart()
  await wakeAfterSettle(f.host)
  assert.equal(
    f.state().ledger.items.some(row => row.id === 'i1'),
    true,
  )
  assert.equal(
    f.state().sent.some(row => row.commandIds?.includes(done.id)),
    false,
  )
  assert.equal((await f.receipt(done.id))?.state, 'failed')
  assert.deepEqual(f.delivered, [])
})

test('remote PR commands reject changed sibling checks and extra payload fields', async () => {
  const f = fixture()
  await f.host.update(s => ({
    ...s,
    ledger: { ...s.ledger, prs: [FIX_REF] },
    prViews: { ...s.prViews, views: { [FIX_REF]: BLOCKED_PR } },
  }))
  const press = { action: 'pr-conflicts' as const, ref: FIX_REF }
  const command: RemoteCommand = {
    ...f.command(),
    press,
    expected: await remoteRowDigest(f.state(), pressRowId(press)),
  }
  for (const malformed of [
    { ...press, id: 'i1' },
    { action: 'pr-refresh', ref: FIX_REF },
    { action: 'thread-draft', ref: FIX_REF },
    { action: 'pr-open', ref: FIX_REF },
    { ...press, ref: 'gitlab.com/project!12' },
    { ...press, ref: 'gitlab.com/group/project!0' },
    { ...press, ref: 'gitlab.com/group/project!12!3' },
    { ...press, ref: 'gitlab.com:123456/group/project!12' },
    { ...press, ref: 'gitlab.com/group/sub/project#12' },
    { ...press, ref: `gitlab.com/${'g/'.repeat(127)}p!12` },
    { ...press, ref: 'gitlab.com/../..!12' },
    { ...press, ref: '../../..!1' },
    { ...press, ref: 'gitlab.com/./project!12' },
    { ...press, ref: '-x/g/p!1' },
    { ...press, ref: 'gitlab.com/-group/project!12' },
  ])
    assert.equal(pressFile(JSON.stringify({ ...command, press: malformed })).ok, false)
  for (const ref of [
    'gitlab.com/group/sub/project!12',
    'gitlab.example.com:8443/group/project!7',
    'gitlab.com/my.group/.dotfiles!3',
  ])
    assert.equal(pressFile(JSON.stringify({ ...command, press: { ...press, ref } })).ok, true)
  assert.equal(
    pressFile(JSON.stringify({ ...f.command(), press: { action: 'type', id: 'i1', text: 'Hello', ref: FIX_REF } })).ok,
    false,
  )
  await f.host.update(s => ({
    ...s,
    prViews: {
      ...s.prViews,
      views: {
        [FIX_REF]: { ...BLOCKED_PR, checks: [...BLOCKED_PR.checks, { name: 'new check', bucket: 'fail', url: null }] },
      },
    },
  }))
  await f.run(command)
  assert.equal((await f.receipt(command.id))?.state, 'stale')
  assert.deepEqual(f.delivered, [])
})

const FAILED: PrCheck = { name: 'test', bucket: 'fail', url: 'https://github.com/acme/app/actions/runs/1/job/1' }
const PASSED: PrCheck = { name: 'lint', bucket: 'pass', url: 'https://github.com/acme/app/actions/runs/1/job/2' }
const WAITING: PrThread = {
  id: 'waiting',
  author: 'sam',
  reply: null,
  isWaiting: true,
  isOutdated: false,
  isLinesChanged: false,
  path: 'src/a.ts',
  line: 4,
  body: 'Rename this.',
  url: 'https://github.com/acme/app/pull/12#discussion_r1',
  at: 5,
}
const DRAWN_PR: PrView = {
  ...BLOCKED_PR,
  headSha: 'a1',
  checks: [FAILED, PASSED],
  threads: [WAITING, { ...WAITING, id: 'answered', isWaiting: false }],
}

const OUTDATED_ORDER: PrOrder = {
  refs: [FIX_REF],
  label: null,
  why: null,
  statuses: { [FIX_REF]: { status: 'ready', threads: [], failing: [] } },
  dismissed: [],
  by: 'Claude',
  at: 1,
}

const withPr = (s: Session, pr: PrView): Session => ({
  ...s,
  ledger: { ...s.ledger, prs: [FIX_REF], prOrder: OUTDATED_ORDER },
  prViews: { ...s.prViews, views: { [FIX_REF]: pr } },
})

function readFromPublishedFile(session: Session): Session {
  const source = { host: 'omp', agent: 'omp', sessionId: 's1', terminal: 't1', writtenAt: 5 } as const
  const read = readSession(publishedText(source, session, () => undefined))
  if (read.is !== 'read') throw new Error(`The published session is ${read.is}`)

  return read.published
}

async function pressOf(press: PrPress, drawn: PrView, seen: (s: Session) => Session, current = drawn) {
  const f = fixture()
  f.host.refreshPrs = async () => undefined
  await f.host.update(s => withPr(s, drawn))
  const command: RemoteCommand = {
    ...f.command(),
    press,
    expected: await remoteRowDigest(seen(f.state()), pressRowId(press)),
  }
  await f.host.update(s => withPr(s, current))
  await f.run(command)

  return { state: (await f.receipt(command.id))?.state, delivered: f.delivered }
}

const outcomeOf = async (...args: Parameters<typeof pressOf>) => (await pressOf(...args)).state

const DISMISS: PrPress = { action: 'pr-dismiss', ref: FIX_REF }

const CHANGES: [string, Partial<PrView>, 'applied' | 'stale'][] = [
  ['the head commit', { headSha: 'b2' }, 'stale'],
  ['the state', { state: 'MERGED' }, 'stale'],
  ['the mergeable state', { mergeable: 'MERGEABLE' }, 'stale'],
  ['the review decision', { reviewDecision: 'APPROVED' }, 'stale'],
  ['a failing check', { checks: [{ ...FAILED, url: null }, PASSED] }, 'stale'],
  ['a waiting thread', { threads: [{ ...WAITING, body: 'Rename both.' }] }, 'stale'],
  ["a passed check's details", { checks: [FAILED, { ...PASSED, url: null, finishedAt: 9 }] }, 'applied'],
]

for (const [changed, change, state] of CHANGES) {
  test(`a PR press drawn from the published file is ${state} once ${changed} changed`, async () => {
    assert.equal(await outcomeOf(DISMISS, DRAWN_PR, readFromPublishedFile, { ...DRAWN_PR, ...change }), state)
  })
}

const PRESSES: [PrPress, PrView][] = [
  [DISMISS, DRAWN_PR],
  [{ action: 'pr-refresh' }, DRAWN_PR],
  [{ action: 'pr-rank-again' }, DRAWN_PR],
  [{ action: 'pr-clear-finished' }, { ...DRAWN_PR, state: 'MERGED' }],
]

for (const [press, pr] of PRESSES) {
  test(`${press.action} applies when drawn from the published file and from an older file with every check`, async () => {
    assert.equal(await outcomeOf(press, pr, readFromPublishedFile), 'applied')
    assert.equal(await outcomeOf(press, pr, s => s), 'applied')
  })
}

const LONG_COMMENT = `Guard the read.\n\n${'Check the value first. '.repeat(70)}`
const ADDRESS: PrPress = { action: 'thread-address', ref: FIX_REF, thread: WAITING.id }
const COMMENT_EDITS: [string, string, 'applied' | 'stale'][] = [
  ['has not changed', LONG_COMMENT, 'applied'],
  ['changed only past the part a look draws', `${LONG_COMMENT} Then log it.`, 'applied'],
  ['changed in the part a look draws', LONG_COMMENT.replace('Check', 'Test'), 'stale'],
]

for (const [changed, body, state] of COMMENT_EDITS) {
  test(`Address on a long comment drawn from the published file is ${state} when the comment ${changed}`, async () => {
    const drawn = { ...DRAWN_PR, threads: [{ ...WAITING, body: LONG_COMMENT }] }
    const current = { ...drawn, threads: [{ ...WAITING, body }] }
    const pressed = await pressOf(ADDRESS, drawn, readFromPublishedFile, current)

    assert.equal(pressed.state, state)
    assert.equal(pressed.delivered.length, state === 'applied' ? 1 : 0)
    if (state === 'applied') assert.ok(pressed.delivered[0]?.includes(`> ${body.split('\n').at(-1)}`))
  })
}

test('a remote Dismiss on a GitLab merge request applies', async () => {
  const f = fixture()
  const ref = 'gitlab.com/group/sub/project!12'
  await f.host.update(s => ({
    ...s,
    ledger: { ...s.ledger, prs: [ref] },
    prViews: { ...s.prViews, views: { [ref]: { ...BLOCKED_PR, ref, number: 12 } } },
  }))
  const press = { action: 'pr-dismiss' as const, ref }
  const command: RemoteCommand = {
    ...f.command(),
    press,
    expected: await remoteRowDigest(f.state(), pressRowId(press)),
  }
  assert.equal(pressFile(JSON.stringify(command)).ok, true)
  await f.run(command)
  assert.equal((await f.receipt(command.id))?.state, 'applied')
  assert.deepEqual(f.state().ledger.prs, [])
  assert.deepEqual(f.delivered, [])
})

for (const currentTurn of [false, true]) {
  test(`Done receipt waits only for an eligible notification, current turn ${currentTurn}`, async () => {
    const f = fixture()
    await f.host.update(s => ({
      ...s,
      lastActions: {},
      ledger: {
        ...s.ledger,
        closed: [],
        items: s.ledger.items.map(item =>
          item.kind === 'task'
            ? {
                ...item,
                id: item.id === s.ledger.items.find(i => i.kind === 'task')!.id ? 'i2' : item.id,
                turn: s.ledger.turn - (currentTurn ? 0 : 1),
              }
            : item,
        ),
      },
    }))
    const command: RemoteCommand = {
      ...f.command(),
      expected: await remoteRowDigest(f.state(), 'i2'),
      press: { action: 'done', id: 'i2' },
    }
    await f.run(command)
    assert.equal((await f.receipt(command.id))?.state, 'applied')
    assert.equal((await f.receipt(command.id))?.pendingDelivery, currentTurn)
    f.advance(2000)
    await wakeAfterSettle(f.host)
    assert.equal(f.delivered.length, currentTurn ? 1 : 0)
    if (currentTurn) {
      const delivery = (await f.commands.read()).commands[command.id]!.deliveryId!
      assert.ok(delivery)
      await markArrived(f.commands, delivery)
      assert.equal((await f.receipt(command.id))?.delivered, true)
    }
    assert.equal((await f.receipt(command.id))?.pendingDelivery, false)
    f.restart()
    await f.run(command)
    assert.equal(f.delivered.length, currentTurn ? 1 : 0)
  })
}

test('Resume is durable, sends once, and refuses a changed or non-resumable stop', async () => {
  const f = fixture()
  f.host.supportsResume = true
  await f.host.update(s => ({
    ...s,
    stop: { kind: 'api-error', apiError: null, detail: 'overloaded', resets: null, at: 999999 },
    presence: { ...s.presence, isTurnRunning: false },
  }))
  const resume = {
    ...f.command(),
    press: { action: 'resume', id: 'session' },
    expected: await remoteRowDigest(f.state(), 'session'),
  } as RemoteCommand
  assert.equal(pressFile(JSON.stringify(resume)).ok, true)
  assert.equal(pressFile(JSON.stringify({ ...resume, press: { action: 'resume', id: 'i1' } })).ok, false)
  await f.run(resume)
  f.restart()
  await f.run(resume)
  assert.deepEqual(f.delivered, ['Continue'])
  const repeated = { ...f.command(), press: resume.press, expected: await remoteRowDigest(f.state(), 'session') }
  await f.run(repeated)
  assert.equal(f.delivered.length, 1)
  await f.host.update(s => ({
    ...s,
    stop: { kind: 'sign-in', apiError: null, detail: 'expired', resets: null, at: 1000010 },
  }))
  const denied = { ...f.command(), press: resume.press, expected: await remoteRowDigest(f.state(), 'session') }
  await f.run(denied)
  assert.equal(f.delivered.length, 1)
  const stale = { ...f.command(), press: resume.press, expected: await remoteRowDigest(f.state(), 'session') }
  await f.host.update(s => ({ ...s, stop: null }))
  await f.run(stale)
  assert.equal(f.delivered.length, 1)
})

test('a host without Resume support keeps its refusal after another command and a restart', async () => {
  const f = fixture()
  await f.host.update(s => ({
    ...s,
    stop: { kind: 'api-error', apiError: null, detail: 'overloaded', resets: null, at: 999999 },
    presence: { ...s.presence, isTurnRunning: false },
  }))
  const command: RemoteCommand = {
    ...f.command(),
    press: { action: 'resume', id: 'session' },
    expected: await remoteRowDigest(f.state(), 'session'),
  }
  await f.run(command)
  const stale = { ...f.command(), expected: 'a different row version' }
  await f.run(stale)
  assert.equal((await f.receipt(stale.id))?.state, 'stale')
  f.restart()
  assert.equal(f.delivered.length, 0)
  assert.equal((await f.receipt(command.id))?.state, 'refused')
})
