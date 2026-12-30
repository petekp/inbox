import { expect, test } from 'bun:test'
import type { Result } from '../app.contract'
import { goThereButton } from '../bridge/go-there'
import { SCOPE_ALL_ID } from '../view-limits'
import { VIEW_SCHEMA } from '../wire-schema'
import { startFixture } from './fixture-server'

type Inbox = Result<'loadInbox'>

test('a task that names another session opens it at its question, from its own page and from All', async () => {
  const fixture = await startFixture({ namesAnother: true })
  try {
    const viewOf = async (session: string) =>
      (await (await fixture.fetch(`/api/view?schema=${VIEW_SCHEMA}&session=${session}`)).json()) as Inbox
    const rowsNaming = (view: Inbox) => view.asks.filter(row => row.title.startsWith('Answer Garden Planner tab'))
    const own = rowsNaming(await viewOf(fixture.session))
    const all = rowsNaming(await viewOf(SCOPE_ALL_ID))
    expect([own.length, all.length]).toEqual([1, 1])

    for (const row of [...own, ...all]) {
      const [first, ...others] = row.shownActions
      const [, id = '', ask] = first?.key.split(':') ?? []
      expect(first).toMatchObject({ label: 'Go to session', primary: true, disabled: false, command: 'session' })
      expect(others.map(button => button.label)).toEqual(['Done', 'Reply', 'Explain', 'Dismiss'])
      expect(others.some(button => button.primary)).toBe(false)
      expect(row.actions.some(button => button.command === 'session')).toBe(false)
      const opened = await viewOf(id)
      expect(opened.name).toBe('Garden Planner')
      expect(opened.asks.map(shown => shown.id)).toEqual([ask ?? ''])
    }
  } finally {
    await fixture.stop()
  }
})

test('a session with several fitting asks opens with none of them named', () => {
  const to = { key: 'herdr:local:garden' as const, askIds: ['i1', 'i2'] }
  const button = goThereButton({ label: 'Go to session', emphasis: 'primary', to }, () => 'a'.repeat(64))
  expect(button.key).toBe(`session:${'a'.repeat(64)}:`)
})
