import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { Result } from '../app.contract'
import { SCOPE_ALL_ID } from '../view-limits'
import { VIEW_SCHEMA } from '../wire-schema'
import { startFixture } from './fixture-server'

type Inbox = Result<'loadInbox'>
type Row = Inbox['asks'][number]
let fixture: Awaited<ReturnType<typeof startFixture>>

const viewOf = async (session: string) => {
  const query = new URLSearchParams({
    schema: String(VIEW_SCHEMA),
    session,
    viewer: session === SCOPE_ALL_ID ? 'all-sessions-device' : 'one-session-device',
  })
  return (await (await fixture.fetch('/api/view?' + query)).json()) as Inbox
}
const rowsOf = (view: Inbox) => [...view.asks, ...view.findings]
const buttonOf = (row: Row, label: string) => {
  const button = row.allActions.find(a => a.label === label)
  if (!button) throw new Error(row.title + ' has no button named ' + label)
  return button
}
const press = async (row: Row, label: string) => {
  const operation = crypto.randomUUID().replaceAll('-', '')
  const body = { session: SCOPE_ALL_ID, key: buttonOf(row, label).key, operation, text: '', shownSince: 0 }
  const answer = await fixture.fetch('/api/press', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  expect(await answer.json()).toMatchObject({ ok: true })
}
const once = async (session: string, id: string, isDue: (row: Row) => boolean): Promise<Row> => {
  const giveUpAt = Date.now() + 4_000
  while (Date.now() < giveUpAt) {
    const row = rowsOf(await viewOf(session)).find(r => r.id.endsWith(id))
    if (row && isDue(row)) return row
    await Bun.sleep(25)
  }
  throw new Error('The row never came to that state.')
}
const shown = ({ state, feedback, feedbackTone, mark, markColor, options, allActions }: Row) => ({
  ...{ state, feedback, feedbackTone, mark, markColor, options },
  buttons: allActions.map(({ label, emphasis, hotkey, command, disabled }) => ({
    ...{ label, emphasis, hotkey, command, disabled },
  })),
})

beforeEach(async () => {
  fixture = await startFixture()
})
afterEach(() => fixture.stop())

test('a question, a task and a finding dismissed on All sessions keep their place with the Undo of their own page', async () => {
  const open = rowsOf(await viewOf(SCOPE_ALL_ID)).filter(r => r.allActions.some(a => a.label === 'Dismiss'))
  const kinds = ['question', 'task', 'finding']
  for (const kind of kinds) {
    const row = open.find(r => r.kind === kind)
    if (!row) throw new Error('The fixture has no open ' + kind)
    const ownId = row.id.slice(row.id.lastIndexOf('/') + 1)
    await press(row, 'Dismiss')
    const settled = await once(SCOPE_ALL_ID, '/' + ownId, r => r.state === 'settled')
    const own = await once(fixture.session, ownId, r => r.state === 'settled')
    expect(shown(settled)).toEqual(shown(own))

    await once(SCOPE_ALL_ID, '/' + ownId, r => r.allActions.some(a => a.label === 'Undo' && !a.disabled)).then(r =>
      press(r, 'Undo'),
    )
    expect(buttonOf(await once(SCOPE_ALL_ID, '/' + ownId, r => r.state === 'open'), 'Dismiss').disabled).toBe(false)
  }
})
