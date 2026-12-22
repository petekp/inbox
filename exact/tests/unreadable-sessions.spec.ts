import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { publishedSessionPath } from '../../core/remote/herdr'
import type { Unreadable } from '../../core/remote/unreadable'
import { federatedScopedView } from '../bridge/federation'
import { localCatalogId } from '../bridge/local-sessions'
import { readInbox, UnreadableInbox } from '../bridge/read-inbox'
import { SCOPE_ALL_ID } from '../view-limits'

const binding = (session: string, appHome = '/app', machine?: string) => ({
  ...{ source: 'herdr' as const, socket: 's', appHome, session, terminal: `t-${session}` },
  ...(machine === undefined ? {} : { machine }),
})

function listed(session: string, state: 'unavailable' | 'disconnected', unreadable?: Unreadable, machine?: string) {
  const id = localCatalogId(`herdr:${machine ?? 'local'}:${session}`)
  const host = machine ?? 'local'
  const entry = {
    ...{ id, session, name: session, project: 'inbox', location: host, host, agent: 'Claude', state },
    ...{ reason: 'Offline', asks: 0, attention: '', fresh: false, readOnly: true },
  }
  return [id, { binding: binding(session, '/app', machine), entry, ...(unreadable ? { unreadable } : {}) }] as const
}

test('All gives each cause of an unreadable session its own notice, apart from a machine that does not answer', async () => {
  const all = await federatedScopedView({
    scopeId: SCOPE_ALL_ID,
    mode: 'desktop',
    herdrEntries: new Map([
      listed('Newer one', 'unavailable', { cause: 'newer', why: 'format 99' }),
      listed('Damaged one', 'unavailable', { cause: 'damaged', why: 'not valid JSON' }),
      listed('Damaged two', 'unavailable', { cause: 'damaged', why: 'not valid JSON' }),
      listed('Large one', 'unavailable', { cause: 'too-large', why: 'over the size Herdr reads' }),
      listed('Far one', 'disconnected', undefined, 'buildbox'),
    ]),
    metaById: new Map(),
    terminals: [],
    now: 20_000,
  })

  const notices = all.banners.map(b => JSON.stringify(b))
  const naming = (name: string) => notices.filter(n => n.includes(name))
  expect(notices).toHaveLength(4)
  expect(naming('Newer one')).toHaveLength(1)
  expect(naming('Damaged one')).toEqual(naming('Damaged two'))
  expect(naming('Large one')).toHaveLength(1)
  expect(notices.filter(n => n.includes("Can't reach"))).toEqual(naming('buildbox'))
})

test('reading a damaged or newer session file says which it is', async () => {
  const appHome = await mkdtemp(join(tmpdir(), 'inbox-unreadable-'))
  try {
    const causeOf = async (session: string, text: string) => {
      const path = publishedSessionPath(appHome, session)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, text)
      return readInbox(binding(session, appHome), true).then(
        () => 'read',
        error => (error instanceof UnreadableInbox ? error.unreadable.cause : error),
      )
    }
    expect(await causeOf('damaged', '{"format": 1, "sess')).toBe('damaged')
    expect(await causeOf('newer', JSON.stringify({ format: 999 }))).toBe('newer')
  } finally {
    await rm(appHome, { recursive: true, force: true })
  }
})
