import { expect, setSystemTime, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { publishedSessionPath } from '../../core/remote/herdr'
import { PUBLISH_LIMIT_BYTES } from '../../core/remote/publish-limit'
import type { Unreadable } from '../../core/remote/unreadable'
import type { ScopedUnavailableCause } from '../../core/view/degraded'
import { NEW_SESSION_GRACE_MS } from '../bridge/federation'
import { MAY_HAVE_ASKED_MS, noteLastRead } from '../bridge/last-read'
import { federatedScopedView } from '../bridge/opened-fleet'
import { localCatalogId } from '../bridge/local-sessions'
import { MissingInbox, readInbox, UnreadableInbox } from '../bridge/read-inbox'
import { SCOPE_ALL_ID } from '../view-limits'

const binding = (session: string, appHome = '/app', machine?: string, terminal?: string) => ({
  ...{
    source: 'herdr' as const,
    socket: 's',
    appHome,
    session,
    terminal: terminal ?? (machine ? `${machine}/t-${session}` : `t-${session}`),
  },
  ...(machine === undefined ? {} : { machine, machineId: machine }),
})

function listed(
  name: string,
  state: 'unavailable' | 'disconnected' | 'unsupported' | 'active',
  opts: {
    session?: string
    terminal?: string
    agent?: string
    reason?: string
    unreadable?: Unreadable
    unavailable?: ScopedUnavailableCause
    missing?: boolean
    hadReadable?: boolean
    createdMs?: number
    homeMismatch?: boolean
    hasInbox?: boolean
    machine?: string
    appHome?: string
  } = {},
) {
  const session = opts.session ?? name
  const terminal = opts.terminal ?? (opts.machine ? `${opts.machine}/t-${name}` : `t-${name}`)
  const id = localCatalogId(`herdr:${opts.machine ?? 'local'}:${terminal}:${session}`)
  const host = opts.machine ?? 'local'
  const entry = {
    ...{ id, session, name, project: 'inbox', location: host, host, agent: opts.agent ?? 'Claude', state },
    ...{ reason: opts.reason ?? 'Offline', asks: 0, attention: '', fresh: false, readOnly: true },
  }
  return [
    id,
    {
      binding: binding(session, opts.appHome ?? '/app', opts.machine, terminal),
      entry,
      ...(opts.unreadable ? { unreadable: opts.unreadable } : {}),
      ...(opts.unavailable ? { unavailable: opts.unavailable } : {}),
      ...(opts.missing ? { missing: true } : {}),
      ...(opts.hadReadable ? { hadReadable: true } : {}),
      ...(opts.createdMs !== undefined ? { createdMs: opts.createdMs } : {}),
      ...(opts.homeMismatch ? { homeMismatch: true } : {}),
      hasInbox: opts.hasInbox ?? true,
    },
  ] as const
}

test('All names each unreadable, unavailable, and unsupported cause with its true reason', async () => {
  const all = await federatedScopedView({
    scopeId: SCOPE_ALL_ID,
    mode: 'desktop',
    herdrEntries: new Map([
      listed('Newer one', 'unavailable', { unreadable: { cause: 'newer', why: 'format 99' } }),
      listed('Damaged one', 'unavailable', { unreadable: { cause: 'damaged', why: 'not valid JSON' } }),
      listed('Damaged two', 'unavailable', { unreadable: { cause: 'damaged', why: 'not valid JSON' } }),
      listed('Large one', 'unavailable', { unreadable: { cause: 'too-large', why: 'over the size Herdr reads' } }),
      listed('No identity A', 'unavailable', { session: '', terminal: 't-noid-a', unavailable: 'no-identity' }),
      listed('No identity B', 'unavailable', { session: '', terminal: 't-noid-b', unavailable: 'no-identity' }),
      listed('Unverified one', 'unavailable', { unavailable: 'unverified-agent' }),
      listed('Unsupported agent', 'unsupported', { agent: 'Other', unavailable: 'unsupported-agent' }),
      listed('Unsupported host', 'unsupported', { machine: 'remotebox', unavailable: 'unsupported-host' }),
      listed('Far one', 'disconnected', { machine: 'buildbox' }),
      listed('Without inbox', 'unavailable', { session: '', unavailable: 'no-identity', hasInbox: false }),
    ]),
    metaById: new Map(),
    terminals: [],
    now: 20_000,
  })

  const notices = all.banners.map(b => `${b.title} ${b.body}`)
  const naming = (name: string) => notices.filter(n => n.includes(name))
  expect(notices).toHaveLength(8)
  expect(naming('Without inbox')).toEqual([])
  const newer = naming('Newer one')
  expect(newer).toHaveLength(1)
  const [message] = newer
  expect(message).toContain('Inbox helper on your Mac is too old')
  expect(message).not.toMatch(/This panel|start an agent in Herdr/)
  expect(naming('Damaged one')).toEqual(naming('Damaged two'))
  expect(naming('Large one')).toHaveLength(1)
  expect(naming('Large one')[0]).toContain('1\u00a0MB')
  expect(naming('No identity A')).toHaveLength(1)
  expect(naming('No identity A')).toEqual(naming('No identity B'))
  expect(naming('No identity A')[0]).toContain('valid Inbox identities')
  expect(naming('Unverified one')).toHaveLength(1)
  expect(naming('Unverified one')[0]).toContain("Couldn't verify")
  expect(naming('Unsupported agent')).toHaveLength(1)
  expect(naming('Unsupported agent')[0]).toContain("doesn't support yet")
  expect(naming('Unsupported host')).toHaveLength(1)
  expect(naming('Unsupported host')[0]).toContain('remote host needs its own Inbox connection')
  expect(notices.filter(n => n.includes("Can't reach"))).toEqual(naming('buildbox'))
  expect(all.asksEmptyTitle).not.toBe('All caught up')
})

test('All warns about a session it cannot read only when an ask or a PR may wait there', async () => {
  const bannersOf = async (...sessions: ReturnType<typeof listed>[]) => {
    const all = await federatedScopedView({
      ...{ scopeId: SCOPE_ALL_ID, mode: 'mobile', herdrEntries: new Map(sessions) },
      ...{ metaById: new Map(), terminals: [], now: 20_000 },
    })
    expect(all.asksEmptyTitle).not.toBe('All caught up')
    return all.banners.map(b => `${b.title} ${b.body}`)
  }
  const lastRead = async (asks: number, prs: number, ...[, { binding }]: ReturnType<typeof listed>) =>
    noteLastRead(binding, { asks, prs, isWorking: false }, null)
  const quietAway = listed('Quiet away', 'disconnected', { machine: 'attic' })
  const quietLost = listed('Quiet lost', 'unavailable', { missing: true, hadReadable: true })
  const asksAway = listed('Asks away', 'disconnected', { machine: 'buildbox' })
  const hasPr = listed('Has a PR', 'disconnected')
  const wroteSince = listed('Wrote since', 'unavailable', { unreadable: { cause: 'newer', why: 'format 99' } })
  await lastRead(0, 0, ...quietAway)
  await lastRead(0, 0, ...quietLost)
  await lastRead(0, 0, ...wroteSince)
  await lastRead(1, 0, ...asksAway)
  await lastRead(0, 1, ...hasPr)

  expect(await bannersOf(quietAway, quietLost)).toEqual([])

  const [ask, ...others] = await bannersOf(quietAway, asksAway)
  expect(others).toEqual([])
  expect(ask).toContain("Can't reach buildbox.")
  expect(ask).toContain('"Asks away"')
  expect(ask).not.toMatch(/attic|Quiet/)

  expect(await bannersOf(hasPr)).toHaveLength(1)
  expect(await bannersOf(listed('Never read', 'disconnected'))).toHaveLength(1)
  expect(await bannersOf(wroteSince)).toHaveLength(1)
})

test('All warns about a session with nothing open on a computer out of reach once its agent, at work then, may have asked', async () => {
  const away = [
    listed('Was working', 'disconnected', { machine: 'loft' }),
    listed('Was at rest', 'disconnected', { machine: 'cellar' }),
  ]
  const noticesAt = async (at: number) => {
    setSystemTime(at)
    const { banners } = await federatedScopedView({
      ...{ scopeId: SCOPE_ALL_ID, mode: 'mobile', herdrEntries: new Map(away) },
      ...{ metaById: new Map(), terminals: [], now: at },
    })
    return banners.map(b => `${b.title} ${b.body}`)
  }
  const start = Date.now()
  try {
    for (const readAt of [start - MAY_HAVE_ASKED_MS, start]) {
      setSystemTime(readAt)
      for (const [, { binding, entry }] of away)
        await noteLastRead(binding, { asks: 0, prs: 0, isWorking: entry.name === 'Was working' }, null)
    }
    expect(await noticesAt(start + MAY_HAVE_ASKED_MS - 1)).toEqual([])
    const [notice, ...others] = await noticesAt(start + MAY_HAVE_ASKED_MS)
    expect(others).toEqual([])
    expect(notice).toContain("Can't reach loft.")
    expect(notice).toContain('"Was working"')
    expect(notice).not.toMatch(/cellar|at rest/)
  } finally {
    setSystemTime()
  }
})

test('All keeps new unwritten sessions quiet as reading while flagging stale, previously-read, and mismatched missing files', async () => {
  const now = 100_000
  const brandNew = await federatedScopedView({
    scopeId: SCOPE_ALL_ID,
    mode: 'desktop',
    herdrEntries: new Map([
      listed('Brand new', 'unavailable', {
        missing: true,
        hadReadable: false,
        homeMismatch: false,
        createdMs: now - (NEW_SESSION_GRACE_MS - 1000),
      }),
    ]),
    metaById: new Map(),
    terminals: [],
    now,
  })
  expect(brandNew.banners).toEqual([])
  expect(brandNew.asksEmptyTitle).toBe('Reading 1 session…')
  expect(brandNew.statusRows.some(r => r.title.includes('Brand new'))).toBe(true)

  const staleOrBroken = await federatedScopedView({
    scopeId: SCOPE_ALL_ID,
    mode: 'desktop',
    herdrEntries: new Map([
      listed('Stale missing', 'unavailable', {
        missing: true,
        hadReadable: false,
        createdMs: now - NEW_SESSION_GRACE_MS,
      }),
      listed('Vanished file', 'unavailable', {
        missing: true,
        hadReadable: true,
        createdMs: now - 1000,
      }),
      listed('Wrong home', 'unavailable', {
        missing: true,
        hadReadable: false,
        homeMismatch: true,
        createdMs: now - 1000,
      }),
    ]),
    metaById: new Map(),
    terminals: [],
    now,
  })
  const notices = staleOrBroken.banners.map(b => `${b.title} ${b.body}`)
  expect(notices).toHaveLength(1)
  expect(notices[0]).toContain('No inbox files were found')
  expect(notices[0]).toContain('Stale missing')
  expect(notices[0]).toContain('Vanished file')
  expect(notices[0]).toContain('Wrong home')
  expect(staleOrBroken.asksEmptyTitle).not.toBe('All caught up')
  expect(staleOrBroken.statusDetail).toContain('3 sessions')
})

test('reading local missing, too-large, damaged, and newer session files classifies each cause accurately', async () => {
  const appHome = await mkdtemp(join(tmpdir(), 'inbox-unreadable-local-'))
  try {
    const outcomeOf = async (session: string, text: string | null) => {
      const path = publishedSessionPath(appHome, session)
      if (text !== null) {
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, text)
      }
      return readInbox(binding(session, appHome), true).then(
        () => 'read',
        error => {
          if (error instanceof MissingInbox) return 'missing'
          if (error instanceof UnreadableInbox) return error.unreadable.cause
          return error
        },
      )
    }
    expect(await outcomeOf('missing-one', null)).toBe('missing')
    expect(await outcomeOf('too-large', 'x'.repeat(PUBLISH_LIMIT_BYTES + 16))).toBe('too-large')
    expect(await outcomeOf('damaged', '{"format": 1, "sess')).toBe('damaged')
    expect(await outcomeOf('newer', JSON.stringify({ format: 999 }))).toBe('newer')
  } finally {
    await rm(appHome, { recursive: true, force: true })
  }
})

test('remote reads classify too-large, missing, unreadable, disconnected, and cap hc calls on damaged files without leaking paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-unreadable-remote-'))
  let worker: Bun.Subprocess<'ignore', 'pipe', 'pipe'> | undefined
  try {
    const statePath = join(root, 'state.json')
    const callsPath = join(root, 'calls.jsonl')
    const secretDir = join(root, 'private-secret-home')
    await writeFile(statePath, JSON.stringify({ mode: 'oversized-text', connected: true }))
    const shim = join(root, 'hc')
    await writeFile(
      shim,
      `#!${process.execPath}
import { appendFileSync, readFileSync } from 'node:fs';
const state = JSON.parse(readFileSync(${JSON.stringify(statePath)}, 'utf8'));
const input = await new Response(Bun.stdin.stream()).text();
const req = JSON.parse(input.trim());
appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(req.method) + '\\n');
if (req.method === 'machine.list') {
  const list = [{ id: 'box', name: 'box', state: state.connected ? 'connected' : 'disconnected' }];
  console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { machines: list } }));
} else if (req.method === 'terminal.list') {
  console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { terminals: [{ address: 't1', state: 'live', labels: { 'inbox.session': 'mismatch-id' }, status: { app: 'claude-code' }, foreground: { argv: ['claude'] } }] } }));
} else if (req.method === 'file.read') {
  if (state.mode === 'oversized-text') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { text: 'a'.repeat(${PUBLISH_LIMIT_BYTES + 64}), first: 1, last: 1, lines: 1 } }));
  } else if (state.mode === 'over-8mb') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, error: { message: 'line 1 is over 8 MB' } }));
  } else if (state.mode === 'truncated') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { text: '{}', first: 1, last: 1, lines: 2 } }));
  } else if (state.mode === 'missing') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, error: { message: 'ENOENT: no such file or directory, open ' + req.params.path } }));
  } else if (state.mode === 'denied') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, error: { message: 'EACCES: permission denied, open ' + req.params.path } }));
  } else if (state.mode === 'damaged') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { text: '{"format": 1, "broken', first: 1, last: 1, lines: 1 } }));
  }
}
`,
    )
    await chmod(shim, 0o700)
    const readInboxModule = resolve(import.meta.dir, '../bridge/read-inbox.ts')
    const remoteModule = resolve(import.meta.dir, '../bridge/remote.ts')
    const viewModule = resolve(import.meta.dir, '../bridge/view.ts')
    const program = join(root, 'check.ts')
    await writeFile(
      program,
      `
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { publishedSessionPath } from ${JSON.stringify(resolve(import.meta.dir, '../../core/remote/herdr.ts'))};
import { MissingInbox, readInbox, UnreadableInbox } from ${JSON.stringify(readInboxModule)};
import { HostUnreachableError } from ${JSON.stringify(remoteModule)};
import { currentView } from ${JSON.stringify(viewModule)};
const statePath = ${JSON.stringify(statePath)};
const callsPath = ${JSON.stringify(callsPath)};
const secretDir = ${JSON.stringify(secretDir)};
const makeBinding = (session: string) => ({
  source: 'herdr' as const,
  socket: '/fixture/core.sock',
  appHome: secretDir,
  session,
  terminal: 'box/t1',
  machine: 'box',
  machineId: 'box',
});
async function setMode(mode: string, connected = true) {
  await writeFile(statePath, JSON.stringify({ mode, connected }));
  await writeFile(callsPath, '');
}
async function readCalls() {
  const text = await readFile(callsPath, 'utf8');
  return text.split('\\n').filter(Boolean).map(line => JSON.parse(line));
}
await setMode('oversized-text');
await assert.rejects(
  readInbox(makeBinding('s1'), true),
  error => error instanceof UnreadableInbox && error.unreadable.cause === 'too-large',
);
await setMode('over-8mb');
await assert.rejects(
  readInbox(makeBinding('s2'), true),
  error => error instanceof UnreadableInbox && error.unreadable.cause === 'too-large',
);
await setMode('truncated');
await assert.rejects(
  readInbox(makeBinding('s3'), true),
  error => error instanceof UnreadableInbox && error.unreadable.cause === 'too-large',
);
await setMode('missing');
await assert.rejects(
  readInbox(makeBinding('s4'), true),
  error => error instanceof MissingInbox && !error.message.includes('private-secret-home'),
);
await setMode('denied');
await assert.rejects(
  readInbox(makeBinding('s5'), true),
  error =>
    error instanceof UnreadableInbox &&
    error.unreadable.cause === 'read-failed' &&
    !error.message.includes('private-secret-home') &&
    !error.unreadable.why.includes('private-secret-home'),
);
await setMode('damaged', false);
await assert.rejects(
  readInbox(makeBinding('s6'), true),
  error => error instanceof HostUnreachableError,
);
await setMode('damaged', true);
await assert.rejects(
  readInbox(makeBinding('s7'), { retryTorn: false, verifiedConnected: true }),
  error => error instanceof UnreadableInbox && error.unreadable.cause === 'damaged',
);
assert.deepEqual(await readCalls(), ['file.read']);
await setMode('damaged', true);
await assert.rejects(
  readInbox(makeBinding('s8'), true),
  error => error instanceof UnreadableInbox && error.unreadable.cause === 'damaged',
);
assert.deepEqual(await readCalls(), ['machine.list', 'file.read', 'file.read']);
const mismatchHome = ${JSON.stringify(join(root, 'local-mismatch'))};
const mismatchPath = publishedSessionPath(mismatchHome, 'mismatch-id');
await mkdir(dirname(mismatchPath), { recursive: true });
await writeFile(mismatchPath, JSON.stringify({
  format: 1,
  host: 'claude-code',
  agent: 'Claude',
  sessionId: 'different-session',
  terminal: 't1',
  writtenAt: Date.now(),
  session: { ledger: { items: [], closed: [], findings: [], closedFindings: [], prs: [], dismissedPrs: [], turn: 0 }, lastActions: {}, prViews: { views: {} }, presence: { isTurnRunning: false, turnsStarted: 0 }, sent: [], stop: null },
}));
await assert.rejects(
  currentView(0, { source: 'herdr', socket: '/fixture/core.sock', appHome: mismatchHome, session: 'mismatch-id', terminal: 't1' }, true),
  error => error instanceof UnreadableInbox && error.unreadable.cause === 'damaged',
);
console.log('remote unreadable checks passed');
`,
    )
    worker = Bun.spawn([process.execPath, program], {
      env: {
        PATH: root + ':' + (process.env.PATH ?? '/usr/bin:/bin'),
        INBOX_RUNTIME_ROOT: root,
      },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stdout, stderr, code] = await Promise.all([
      new Response(worker.stdout).text(),
      new Response(worker.stderr).text(),
      worker.exited,
    ])
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' })
    expect(stdout.trim()).toBe('remote unreadable checks passed')
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill()
      await worker.exited
    }
    await rm(root, { recursive: true, force: true })
  }
}, 30000)
