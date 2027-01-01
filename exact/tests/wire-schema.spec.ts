import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from 'bun:test'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { NO_HOLDS } from '../../core/view/timing'
import type { Result } from '../app.contract'
import { clientSnapshot, schemaMismatch } from '../bridge/client-schema'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { projectInbox } from '../bridge/inbox-projection'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { viewRequest } from '../bridge/view-request'
import { fixtureSession } from '../tools/fixture-state'
import { SCOPE_ALL_ID } from '../view-limits'
import {
  canonicalWireSchema,
  parseContractShapes,
  VIEW_SCHEMA,
  WIRE_ROOT_SHAPES,
  WIRE_SHAPE_FINGERPRINT,
} from '../wire-schema'

const modelSource = ['../points-model.contract', '../goal-model.contract', '../model.contract']
  .map(path => readFileSync(resolve(import.meta.dir, path), 'utf8'))
  .join('\n')

function assertMatchesShape(
  shapes: ReturnType<typeof parseContractShapes>,
  shapeName: string,
  value: unknown,
  path: string,
) {
  const fields = shapes[shapeName]
  if (!fields) throw new Error(`Unknown shape ${shapeName} at ${path}`)
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`Expected object for ${shapeName} at ${path}`)
  const record = value as Record<string, unknown>
  const expected = Object.keys(fields).sort()
  const actual = Object.keys(record).sort()
  expect({ path, shape: shapeName, keys: actual }).toEqual({ path, shape: shapeName, keys: expected })
  for (const [key, type] of Object.entries(fields)) {
    const fieldValue = record[key]
    if (type.endsWith('[]')) {
      const elemType = type.slice(0, -2)
      expect(Array.isArray(fieldValue)).toBe(true)
      const list = fieldValue as unknown[]
      if (shapes[elemType]) {
        for (const [index, item] of list.entries())
          assertMatchesShape(shapes, elemType, item, `${path}.${key}[${index}]`)
      }
    } else if (shapes[type]) {
      assertMatchesShape(shapes, type, fieldValue, `${path}.${key}`)
    }
  }
}

test('model.contract wire shapes match WIRE_SHAPE_FINGERPRINT for VIEW_SCHEMA', () => {
  const canonical = canonicalWireSchema(modelSource)
  const actual = createHash('sha256').update(canonical).digest('hex')
  if (actual !== WIRE_SHAPE_FINGERPRINT) {
    throw new Error(
      `Wire shape in exact/model.contract changed without bumping VIEW_SCHEMA (${VIEW_SCHEMA}) and updating WIRE_SHAPE_FINGERPRINT in exact/wire-schema.ts.\nExpected: ${WIRE_SHAPE_FINGERPRINT}\nActual:   ${actual}`,
    )
  }
  const shapes = parseContractShapes(modelSource)
  for (const root of WIRE_ROOT_SHAPES) expect(shapes[root]).toBeDefined()
})

test('projected session and scoped Inbox snapshots have exact model.contract keys with no unknown fields', async () => {
  const shapes = parseContractShapes(modelSource)
  const now = 1_700_000_000_000
  const state = fixtureSession(now)
  const binding = {
    source: 'demo' as const,
    socket: '/fixture/core.sock',
    appHome: '/fixture/app',
    session: 'fixture',
    terminal: 't1',
  }
  const projected = await projectInbox(
    binding,
    state,
    {
      sessionId: binding.session,
      published: state,
      agent: 'Claude',
      signInHost: 'claude-code',
      name: 'Fixture',
      connected: true,
      waiting: true,
      writtenAt: now,
      fetching: false,
      reliable: true,
      canPublish: true,
      durable: true,
      actions: REMOTE_ACTIONS,
    },
    now,
    NO_HOLDS,
    NO_VIEW_PREFERENCES,
  )
  const full: Result<'loadInbox'> = {
    ...projected.snapshot,
    connectionState: 'active',
    key: 'fixture-key',
    readOnly: false,
    rowVersion: 'v1',
    prVersion: 'v1',
  }
  assertMatchesShape(shapes, 'Inbox', clientSnapshot(full, VIEW_SCHEMA), 'session.Inbox')

  const scoped = projectScopedSnapshot({
    scopeId: SCOPE_ALL_ID,
    summaries: [
      {
        format: 1,
        sessionKey: 'herdr:local:claude-code:s1',
        provider: 'herdr',
        client: 'claude-code',
        host: 'local',
        project: 'inbox',
        agent: 'Claude',
        sessionId: 's1',
        name: 'Coordinator',
        role: 'coordinator',
        explicitParentKey: null,
        nativeParentKey: null,
        state: 'waiting',
        writtenAt: now,
        pid: null,
        goal: 'Ship API',
        head: null,
        isTurnRunning: false,
        isStopped: false,
        stopReason: null,
        counts: { needsYou: 1, findings: 0, prs: 0 },
        asks: [
          {
            id: 'q1',
            kind: 'question',
            title: 'Ship API?',
            at: now - 5_000,
            options: ['Ship', 'Hold'],
            rec: 'Ship',
            recReason: 'Tests pass',
            isDesignChoice: false,
            desktopOnly: false,
            holdsUp: ['Release'],
            context: 'Ready to go',
            actions: ['choose', 'reply', 'dismiss'],
          },
        ],
        findings: [],
        prs: [],
        delegates: [],
        unreachableSince: null,
        unreachableWhy: null,
        capabilities: { canFocus: false, remoteActions: ['choose', 'reply', 'dismiss'] },
      },
    ],
    mode: 'mobile',
    now,
  })
  assertMatchesShape(shapes, 'Inbox', clientSnapshot(scoped.view, VIEW_SCHEMA), 'scoped.Inbox')
})

test('schemaMismatch distinguishes gen-1, current, older client, and older helper', () => {
  expect(schemaMismatch(null)).toBeNull()
  expect(schemaMismatch(1)).toBeNull()
  expect(schemaMismatch(VIEW_SCHEMA)).toBeNull()
  expect(schemaMismatch(3)).toEqual({
    code: 'client-older',
    error: 'This Inbox app is older than the helper on your Mac. Update the app to reconnect.',
    supportedSchema: VIEW_SCHEMA,
  })
  expect(schemaMismatch(2)).toEqual({
    code: 'client-older',
    error: 'This Inbox app is older than the helper on your Mac. Update the app to reconnect.',
    supportedSchema: VIEW_SCHEMA,
  })
  expect(schemaMismatch(2, true)).toEqual({
    code: 'client-older',
    error:
      'This Inbox page is older than the helper on your Mac. Reload this page. If that does not help, rebuild the web app on your Mac.',
    supportedSchema: VIEW_SCHEMA,
  })
  expect(schemaMismatch(VIEW_SCHEMA + 1)).toEqual({
    code: 'helper-older',
    error: 'The Inbox helper on your Mac is older than this app. Update the helper to reconnect.',
    supportedSchema: VIEW_SCHEMA,
  })
})

test('viewRequest parses integer schemas and rejects invalid schema values', () => {
  expect(viewRequest({ schema: null }).schema).toBeNull()
  expect(viewRequest({ schema: '' }).schema).toBeNull()
  expect(viewRequest({ schema: '1' }).schema).toBe(1)
  expect(viewRequest({ schema: 2 }).schema).toBe(2)
  expect(viewRequest({ schema: String(VIEW_SCHEMA) }).schema).toBe(VIEW_SCHEMA)
  expect(viewRequest({ schema: VIEW_SCHEMA + 1 }).schema).toBe(VIEW_SCHEMA + 1)
  expect(() => viewRequest({ schema: 0 })).toThrow('Invalid view schema.')
  expect(() => viewRequest({ schema: -1 })).toThrow('Invalid view schema.')
  expect(() => viewRequest({ schema: 'abc' })).toThrow('Invalid view schema.')
  expect(() => viewRequest({ schema: 2.5 })).toThrow('Invalid view schema.')
})
