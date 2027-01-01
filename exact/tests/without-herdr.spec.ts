import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { emptySession } from '../../core/view/session-files'
import { fixtureSession } from '../tools/fixture-state'
import { bridge, bridgeRoot, herdrHome, outputOf, SESSION } from './bridge-program'

type Step = {
  herdr?: 'up' | 'slow' | 'refused' | 'ended' | 'moved'
  file?: 'quiet' | 'quiet in t2' | 'asking' | 'holding' | 'locked'
  read: 'list' | 'all' | 'list and all'
}
type Seen = {
  state: string | null
  listed: number
  attention: string
  allAttention: string
  asks: number
  banners: string[]
  empty: string
}

let root = ''

beforeEach(async () => {
  root = await bridgeRoot()
})
afterEach(() => rm(root, { recursive: true, force: true }))

const asking = () => {
  const session = fixtureSession(Date.now())
  return { ...session, presence: { ...session.presence, isTurnRunning: false } }
}

const holding = () => ({
  ...emptySession(),
  lastActions: {
    f1: {
      ...{ kind: 'handoff', action: 'fix', text: 'Fix', at: 1 },
      delivery: { state: 'held', message: 'Fix', until: 1, by: null, waitsForMessage: true },
    },
  },
})

async function seenBy(steps: Step[]): Promise<Seen[]> {
  const { file, published } = await herdrHome(root)
  const texts = {
    quiet: published(emptySession()),
    'quiet in t2': published(emptySession(), 't2'),
    asking: published(asking()),
    holding: published(holding()),
  }
  return outputOf(
    root,
    `import { chmodSync, writeFileSync } from 'node:fs';
import { selectedView, sessionDirectory } from ${bridge('catalog.ts')};
const texts = ${JSON.stringify(texts)};
const file = ${JSON.stringify(file)};
const TERMINALS_KEPT_MS = 1100;
const seen = [];
for (const step of ${JSON.stringify(steps)}) {
  if (step.herdr) writeFileSync(${JSON.stringify(join(root, 'mode'))}, step.herdr);
  if (step.file) await Bun.sleep(20);
  if (step.file === 'locked') chmodSync(file, 0o000);
  else if (step.file) writeFileSync(file, texts[step.file]);
  if (step.read === 'all') await Bun.sleep(TERMINALS_KEPT_MS);
  const entries = step.read === 'all' ? [] : (await sessionDirectory()).entries;
  const entry = entries.find(e => e.session === '${SESSION}');
  const view = step.read === 'list' ? null : await selectedView('scope:all', 0);
  seen.push({
    state: entry?.state ?? null,
    listed: entry?.asks ?? 0,
    attention: entry?.attention ?? '',
    allAttention: entries.find(e => e.id === 'scope:all')?.attention ?? '',
    asks: view?.asks.length ?? 0,
    banners: view?.banners.map(b => b.title + ' ' + b.body) ?? [],
    empty: view?.asksEmptyTitle ?? '',
  });
}
console.log(JSON.stringify(seen));
process.exit(0);`,
    `${root}:/usr/bin:/bin`,
  )
}

const QUIET_FIRST: Step = { herdr: 'up', file: 'quiet', read: 'list and all' }

test('the list names a message that waits, also while Herdr refuses, and All sessions says where it waits', async () => {
  const [up, refused] = await seenBy([
    { herdr: 'up', file: 'holding', read: 'list and all' },
    { herdr: 'refused', read: 'list and all' },
  ])
  expect(up?.attention).toBe('Not sent until you write: Fix')
  expect(up?.allAttention).toMatch(/^Not sent until you write in .+: Fix$/)
  expect(up?.empty).toBe(up?.allAttention)
  expect(refused?.attention).toBe('Not sent until you write: Fix')
})

for (const read of ['list and all', 'all'] as const)
  test(`a question written while Herdr refuses shows, with a notice, once the ${read} is read`, async () => {
    const [before, refused] = await seenBy([QUIET_FIRST, { herdr: 'refused', file: 'asking', read }])
    expect(before).toMatchObject({ asks: 0, banners: [], empty: 'All caught up' })
    expect(refused?.asks).toBeGreaterThan(0)
    expect(refused?.banners).toHaveLength(1)
    expect(refused?.banners[0]).toContain("Can't reach Herdr on ")
    expect(refused?.banners[0]).toContain('what the sessions there last published')
    if (read !== 'all') expect(refused?.listed).toBeGreaterThan(0)
  })

test('a session with nothing open gets no notice while Herdr refuses, and none once its unchanged file is locked', async () => {
  const [, refused, locked] = await seenBy([
    QUIET_FIRST,
    { herdr: 'refused', read: 'list and all' },
    { file: 'locked', read: 'list and all' },
  ])
  expect(refused).toMatchObject({ state: 'disconnected', asks: 0, banners: [] })
  expect(locked).toMatchObject({ asks: 0, banners: [] })
})

test('a file that changed since its last read and cannot be read now gets a notice', async () => {
  await seenBy([QUIET_FIRST])
  const { file, published } = await herdrHome(root)
  await Bun.write(file, published(asking()))
  const [refused] = await seenBy([{ herdr: 'refused', file: 'locked', read: 'list and all' }])
  expect(refused?.asks).toBe(0)
  expect(refused?.banners).toHaveLength(1)
  expect(refused?.banners[0]).toContain('may be missing rows from')
})

for (const herdr of ['refused', 'slow'] as const) {
  test(`a helper that starts with a saved quiet list while Herdr is ${herdr} shows a question written since`, async () => {
    await seenBy([QUIET_FIRST])
    const [started] = await seenBy([{ herdr, file: 'asking', read: 'list and all' }])
    expect(started?.asks).toBeGreaterThan(0)
    expect(started?.banners).toHaveLength(1)
  }, 40_000)

  test(`a helper that starts with no saved list while Herdr is ${herdr} says it cannot reach Herdr`, async () => {
    const [started] = await seenBy([{ herdr, read: 'list and all' }])
    expect(started?.banners).toHaveLength(1)
    expect(started?.banners[0]).toContain("Can't reach Herdr on ")
    expect(started?.empty).toBe('May be out of date')
  }, 40_000)
}

test('a helper that starts with a saved quiet list while Herdr refuses says it may miss sessions it never listed', async () => {
  await seenBy([QUIET_FIRST])
  const [started] = await seenBy([{ herdr: 'refused', read: 'list and all' }])
  expect(started?.banners).toHaveLength(1)
  expect(started?.banners[0]).toContain("Can't reach Herdr on ")
  expect(started?.banners[0]).toContain('may be missing rows')
  expect(started?.empty).toBe('May be out of date')
})

test('a question of a session that returned to an earlier terminal shows while Herdr refuses', async () => {
  const [, moved, returned, refused] = await seenBy([
    QUIET_FIRST,
    { herdr: 'moved', file: 'quiet in t2', read: 'list and all' },
    { herdr: 'up', file: 'quiet', read: 'list and all' },
    { herdr: 'refused', file: 'asking', read: 'list and all' },
  ])
  expect([moved, returned].map(s => s?.banners)).toEqual([[], []])
  expect(refused?.asks).toBeGreaterThan(0)
  expect(refused?.banners).toHaveLength(1)
  expect(refused?.banners[0]).toContain('what the sessions there last published')
})

test('a question the page showed is not dropped in silence once its file cannot be read', async () => {
  const [, shown, locked] = await seenBy([
    { herdr: 'up', file: 'quiet', read: 'list' },
    { file: 'asking', read: 'all' },
    { file: 'locked', read: 'all' },
  ])
  expect(shown?.asks).toBeGreaterThan(0)
  expect(locked?.asks).toBe(0)
  expect(locked?.banners).toHaveLength(1)
})

test('a session that ended with a question open stays ended while Herdr refuses, also after a restart', async () => {
  const [, ended, refused] = await seenBy([
    { herdr: 'up', file: 'asking', read: 'list and all' },
    { herdr: 'ended', read: 'list and all' },
    { herdr: 'refused', read: 'list and all' },
  ])
  const [restarted] = await seenBy([{ herdr: 'refused', read: 'list' }])
  expect([ended, refused, restarted].map(s => s?.state)).toEqual(['ended', 'ended', 'ended'])
  expect(refused).toMatchObject({ asks: 0, banners: [] })
})
