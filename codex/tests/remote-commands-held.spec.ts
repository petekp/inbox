import assert from 'node:assert/strict'
import { test } from 'node:test'
import { remoteRowDigest } from '../../core/remote/remote-commands'
import { press, wakeAfterSettle } from '../../core/runtime/host-press'
import { withRecord } from '../../core/runtime/remote-command-state'
import { pressRowId } from '../../core/view/pr-press'
import { NO_HOLDS } from '../../core/view/timing'
import { BLOCKED_PR, FIX_REF } from '../../tests/session-helpers'
import { remoteCommandFixture as fixture } from './remote-commands-fixture'

test('a held Merge that a companion put back with Undo is not sent once the Undo is cut off', async () => {
  for (const isCutOff of [false, true]) {
    const f = fixture()
    const ready = {
      ...BLOCKED_PR,
      mergeable: 'MERGEABLE' as const,
      reviewDecision: 'APPROVED',
      checks: [],
      threads: [],
    }
    f.host.refreshPrs = async () => {
      const fetchedAt = await f.host.now()
      const views = { [FIX_REF]: { ...ready, headSha: 'a1b2c3', fetchedAt } }
      await f.host.update(s => ({ ...s, prViews: { ...s.prViews, views } }))
    }
    await f.host.update(s => ({ ...s, ledger: { ...s.ledger, prs: [FIX_REF] } }))
    await f.host.refreshPrs()
    f.host.settleWindowMs = 5000
    for (const action of ['pr-merge', 'pr-dismiss'] as const)
      await press(f.host, { action, ref: FIX_REF }, false, NO_HOLDS)
    const undo = { action: 'pr-undo' as const, ref: FIX_REF }
    const expected = await remoteRowDigest(f.state(), pressRowId(undo))
    const command = { ...f.command(), expected, press: undo }
    await f.run(command)
    await f.commands.update(log => {
      const record = log.commands[command.id]
      if (!record) throw new Error('The command was not admitted.')
      const attempting = { ...record, state: 'attempting' as const, runner: { id: 'ended', startedAt: 0 } }
      return isCutOff ? withRecord(log, command.id, attempting) : log
    })
    f.advance(10_000)
    await wakeAfterSettle(f.host)
    assert.equal(f.delivered.length, isCutOff ? 0 : 1)
  }
})
