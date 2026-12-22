import { expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { publishedSessionPath } from '../../core/remote/herdr'
import { PUBLISH_LIMIT_BYTES } from '../../core/remote/herdr-app'
import type { Unreadable } from '../../core/remote/unreadable'
import { federatedScopedView } from '../bridge/federation'
import { localCatalogId } from '../bridge/local-sessions'
import { MissingInbox, readInbox, UnreadableInbox } from '../bridge/read-inbox'
import { SCOPE_ALL_ID } from '../view-limits'

const binding = (session: string, appHome = '/app', machine?: string) => ({
  ...{
    source: 'herdr' as const,
    socket: 's',
    appHome,
    session,
    terminal: machine ? `${machine}/t-${session}` : `t-${session}`,
  },
  ...(machine === undefined ? {} : { machine, machineId: machine }),
})

function listed(
  session: string,
  state: 'unavailable' | 'disconnected' | 'unsupported',
  unreadable?: Unreadable,
  machine?: string,
) {
  const id = localCatalogId(`herdr:${machine ?? 'local'}:${session}`)
  const host = machine ?? 'local'
  const entry = {
    ...{ id, session, name: session, project: 'inbox', location: host, host, agent: 'Claude', state },
    ...{ reason: 'Offline', asks: 0, attention: '', fresh: false, readOnly: true },
  }
  return [id, { binding: binding(session, '/app', machine), entry, ...(unreadable ? { unreadable } : {}) }] as const
}

test('All names each unreadable cause for web and iOS and never says cannot reach for local unavailable or unsupported sessions', async () => {
  const all = await federatedScopedView({
    scopeId: SCOPE_ALL_ID,
    mode: 'desktop',
    herdrEntries: new Map([
      listed('Newer one', 'unavailable', { cause: 'newer', why: 'format 99' }),
      listed('Damaged one', 'unavailable', { cause: 'damaged', why: 'not valid JSON' }),
      listed('Damaged two', 'unavailable', { cause: 'damaged', why: 'not valid JSON' }),
      listed('Large one', 'unavailable', { cause: 'too-large', why: 'over the size Herdr reads' }),
      listed('No identity', 'unavailable'),
      listed('Unsupported one', 'unsupported'),
      listed('Far one', 'disconnected', undefined, 'buildbox'),
    ]),
    metaById: new Map(),
    terminals: [],
    now: 20_000,
  })

  const notices = all.banners.map(b => `${b.title} ${b.body}`)
  const naming = (name: string) => notices.filter(n => n.includes(name))
  expect(notices).toHaveLength(4)
  expect(naming('Newer one')).toHaveLength(1)
  expect(naming('Newer one')[0]).toContain('Inbox helper on your Mac is too old')
  expect(naming('Newer one')[0]).not.toContain('This panel')
  expect(naming('Newer one')[0]).not.toContain('start an agent in Herdr')
  expect(naming('Damaged one')).toEqual(naming('Damaged two'))
  expect(naming('Large one')).toHaveLength(1)
  expect(naming('Large one')[0]).toContain('1\u00a0MB')
  expect(naming('No identity')).toEqual([])
  expect(naming('Unsupported one')).toEqual([])
  expect(notices.filter(n => n.includes("Can't reach"))).toEqual(naming('buildbox'))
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
