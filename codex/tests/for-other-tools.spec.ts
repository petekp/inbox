import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { AGENT_NAMES } from '../../core/domain/client-features'
import { herdrReporter, herdrTarget, herdrTokens } from '../../core/remote/herdr'
import { PANEL_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { localStateFolder } from '../../core/remote/local-provider'
import { writeSessionSummary } from '../../core/remote/session-summary'
import { demoSession } from '../../core/view/demo'
import type { OpenDialog } from '../../core/view/dialog-row'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { summaryFiles } from '../../node-host/summary-files'
import type { Session, Stop } from '../../types'
import { tempDir } from './helpers'

const PAGE = readFileSync(resolve(fileURLToPath(import.meta.url), '../../../docs/for-other-tools.md'), 'utf8')
const NOW = 1_800_000_000_000
const RESTORE = 'Put it back, or raise `format` in SessionSummary and on the page.'

const typesUnder = (heading: string) => {
  const section = PAGE.split(/^## /m).find(part => part.startsWith(heading)) ?? ''
  const rows = [...section.matchAll(/^\| `([^`]+)` \| ([^|]+) \|/gm)]
  assert.notEqual(rows.length, 0, `docs/for-other-tools.md lists nothing under "${heading}"`)

  return rows.map(([, name = '', type = '']) => ({ name, type }))
}

const alternativesIn = (type: string) => type.replaceAll('`', '').split(/, | or /)

const isOfType = (value: unknown, type: string) =>
  alternativesIn(type).some(one => one === JSON.stringify(value) || one === typeof value)

function valuesAt(value: unknown, path: string): unknown[] {
  return path.split('.').reduce<unknown[]>(
    (held, step) =>
      held.flatMap(one => {
        if (one === undefined) return []
        const next = (one as Record<string, unknown>)[step.replace('[]', '')]
        return step.endsWith('[]') ? (next as unknown[]) : [next]
      }),
    [value],
  )
}

const STOP: Stop = { kind: 'usage-limit', apiError: null, detail: 'rate_limit', resets: '7:33pm', at: NOW }

function handedOffSession(): Session {
  const demo = demoSession(NOW, 'Claude')
  const { turnsStarted } = demo.presence
  const last = { kind: 'handoff', action: 'type', text: 'Reply', at: NOW, turnsStarted } as const
  const rows = [...demo.ledger.items, ...demo.ledger.findings]

  return { ...demo, lastActions: Object.fromEntries(rows.map(({ id }) => [id, last])) }
}

function prNotAskedSession(): Session {
  const demo = demoSession(NOW, 'Claude')

  return { ...demo, ledger: { ...demo.ledger, items: demo.ledger.items.filter(({ prAsk }) => !prAsk) } }
}

const SESSIONS: { id: string; session: Session; openDialog: OpenDialog | null }[] = [
  { id: 'demo', session: demoSession(NOW, 'Claude'), openDialog: null },
  { id: 'handed-off', session: handedOffSession(), openDialog: null },
  { id: 'pr-not-asked', session: prNotAskedSession(), openDialog: null },
  { id: 'stopped', session: { ...emptySession(), stop: STOP }, openDialog: null },
  { id: 'permission', session: emptySession(), openDialog: { kind: 'permission', text: 'npm test' } },
  { id: 'dialog', session: emptySession(), openDialog: { kind: 'question', text: 'Which database?' } },
]

async function writtenSummaries(): Promise<unknown[]> {
  const env = { XDG_STATE_HOME: tempDir() }
  const folder = localStateFolder(env)
  if (!folder) throw new Error('XDG_STATE_HOME names no state folder')
  const files = summaryFiles(() => undefined)
  for (const { id: sessionId, session, openDialog } of SESSIONS) {
    const source = {
      client: 'codex' as const,
      sessionId,
      agent: 'Codex',
      projectFolder: null,
      remoteActions: [],
      openDialog,
      env,
    }
    await writeSessionSummary(files, folder, source, session, sessionView(session, NOW, 0), NOW, process.pid, {})
  }
  const summaries = join(env.XDG_STATE_HOME, 'inbox', 'summaries')

  return readdirSync(summaries)
    .filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(readFileSync(join(summaries, name), 'utf8')))
}

async function labelsSet(): Promise<Map<string, string[]>> {
  const target = herdrTarget({ HC_TERMINAL_ID: 't1', HOME: '/home/person' })
  if (!target) throw new Error('HC_TERMINAL_ID names no terminal')
  const set = new Map([[PANEL_LABEL, ['p1']]])
  for (const { id, session } of SESSIONS) {
    const tokens = herdrTokens(session.ledger, session.stop, sessionView(session, NOW, 0), [])
    const run = async (args: readonly string[]) => {
      for (const pair of args.slice(3)) {
        const [name = '', value = ''] = pair.split(/=(.*)/s)
        if (value !== '') set.set(name, [...(set.get(name) ?? []), value])
      }
      return { code: 0, stdout: '', stderr: '' }
    }
    await herdrReporter()(run, async () => ({ target, tokens, session: id }))
  }

  return set
}

test('a written summary has every field listed for other tools, with the type listed', async () => {
  const summaries = await writtenSummaries()
  assert.equal(summaries.length, SESSIONS.length)
  for (const { name, type } of typesUnder('Session summaries')) {
    const values = summaries.flatMap(summary => valuesAt(summary, name))
    assert.notEqual(values.length, 0, `no summary here holds ${name}`)
    for (const value of values)
      assert.ok(isOfType(value, type), `${name} is ${JSON.stringify(value)}, listed as ${type}. ${RESTORE}`)
  }
})

test('the page lists every kind of ask and of handed-off row, and every client, that a summary can hold', async () => {
  const listed = (field: string) =>
    alternativesIn(typesUnder('Session summaries').find(({ name }) => name === field)?.type ?? '').sort()
  const summaries = await writtenSummaries()
  for (const field of ['asks[].kind', 'handedOff[].kind']) {
    const kinds = summaries.flatMap(summary => valuesAt(summary, field))
    assert.deepEqual([...new Set(kinds.map(kind => JSON.stringify(kind)))].sort(), listed(field))
  }
  assert.deepEqual(
    Object.keys(AGENT_NAMES)
      .map(id => JSON.stringify(id))
      .sort(),
    listed('client'),
  )
})

test('Herdr gets every label listed for other tools, with the type listed', async () => {
  const set = await labelsSet()
  for (const { name, type } of typesUnder('Labels on Herdr terminals')) {
    const values = set.get(name) ?? []
    assert.notEqual(values.length, 0, `Inbox set no ${name}. ${RESTORE}`)
    const isTyped = values.every(value => type === 'text' || (type === 'whole number' && /^\d+$/.test(value)))
    if (name === SESSION_LABEL)
      assert.deepEqual(
        values,
        SESSIONS.map(({ id }) => id),
      )
    assert.ok(isTyped, `${name} is ${values.join(', ')}, listed as ${type}. ${RESTORE}`)
  }
})
