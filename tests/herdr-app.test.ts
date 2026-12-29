import type { Timer } from 'claude-code'
import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { EnvelopeSource } from '../core/remote/herdr-envelope'
import { publishedText, startHerdrFile } from '../core/remote/herdr-app'
import { PUBLISH_LIMIT_BYTES } from '../core/remote/publish-limit'
import { listenForHerdrPresses } from '../hooks/mod/mod-herdr'
import type { HerdrCalls } from '../hooks/mod/mod-herdr'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { emptySession } from '../core/view/session-files'
import { recorded } from '../core/runtime/session-presses'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import type { Closed } from '../types'
import { fakeHost } from './session-fake-host'
import { memoryViewerStores } from '../core/runtime/remote-viewers'
import { memoryCommandStore } from './memory-command-store'
import { PRESS_LIFETIME_MS } from '../core/domain/preconditions'
import { BLOCKED_PR, FIX_REF } from './session-helpers'
import type { PrCheck, PrThread, PrView, Session } from '../types'
import { readSession } from '../core/remote/herdr-read'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import { prBlockRows, PR_QUOTE_CHARS, threadRowText } from '../core/view/pr-rows'
import { commentParts, readableComment, readiness } from '../core/domain/prs'
import { clipLabel } from '../core/domain/text'
import { sessionPrs } from '../core/domain/pr-fetch'

const SOURCE: EnvelopeSource = { host: 'omp', agent: 'omp', sessionId: 's1', terminal: 't1', writtenAt: 5 }

const HOLDS = { replies: {}, discarded: {}, shownSince: null }

const closed = (id: string, at: number, ask = 'Ship it?'): Closed => ({
  id,
  kind: 'question',
  ask,
  outcome: 'yes',
  how: 'answered',
  at,
})

describe('publishedText', () => {
  test('a session under the limit is published whole, without trimmed', () => {
    const session = { ...emptySession(), ledger: { ...emptySession().ledger, closed: [closed('c1', 50)] } }
    const envelope = JSON.parse(publishedText(SOURCE, session, () => undefined))

    expect(envelope.trimmed).toBeUndefined()
    expect(envelope.session.ledger.closed).toHaveLength(1)
  })

  const BUCKETS: Record<number, PrCheck['bucket']> = {
    0: 'fail',
    1: 'cancelled',
    2: 'pending',
    3: 'pending',
    4: 'skip',
  }

  const manyPrs = (view: Partial<PrView>, count = 100): Session => {
    const views = Array.from({ length: count }, (_, n): PrView => {
      const ref = `acme/app#${n + 1}`
      const url = `https://github.com/acme/app/pull/${n + 1}`
      const checks = Array.from({ length: 40 }, (_, c): PrCheck => ({
        name: `build and test the package on platform number ${c}`,
        bucket: BUCKETS[c] ?? 'pass',
        url: `https://github.com/acme/app/actions/runs/${n * 100 + c}/job/98765432109?pr=${n + 1}`,
        workflow: 'Continuous integration for pull requests',
        startedAt: 1_700_000_000_000,
        finishedAt: 1_700_000_100_000,
      }))
      const thread = {
        author: 'sam',
        reply: null,
        isOutdated: false,
        isLinesChanged: false,
        path: 'src/a.ts',
        line: 4,
        body: 'Rename this.',
        url: `${url}#discussion_r1`,
        at: 5,
      }
      const threads = [
        { ...thread, id: `waiting-${n}`, isWaiting: true },
        { ...thread, id: `answered-${n}`, isWaiting: false },
      ]
      return { ...BLOCKED_PR, ref, number: n + 1, url, checks, threads, ...view }
    })
    const refs = views.map(v => v.ref)
    const base = emptySession()

    return {
      ...base,
      ledger: {
        ...base.ledger,
        prs: refs,
        prOrder: { refs, label: null, why: null, by: 'Claude', at: 1, statuses: null, dismissed: [] },
      },
      prViews: { ...base.prViews, views: Object.fromEntries(views.map(v => [v.ref, v])) },
    }
  }

  const prsDrawn = (session: Session) =>
    sessionView(session, 10, 1000, NO_HOLDS).prs.drawn.map(({ pr }) => ({
      ref: pr.ref,
      status: readiness(pr),
      rows: prBlockRows<PrThread | PrCheck>(pr, false, { thread: t => t, check: c => c }).rows,
    }))

  const publishedAndRead = (session: Session) => {
    const text = publishedText(SOURCE, session, () => undefined)
    const read = readSession(text)
    if (read.is !== 'read') throw new Error(`The published session is ${read.is}`)

    return { bytes: text.length, isTrimmed: JSON.parse(text).trimmed === true, session: read.session }
  }

  test('100 tracked PRs with 40 checks each fit in the file and draw the same rows and status lines', () => {
    const session = manyPrs({})
    const published = publishedAndRead(session)

    expect(JSON.stringify(session).length).toBeGreaterThan(PUBLISH_LIMIT_BYTES)
    expect(published.bytes).toBeLessThan(PUBLISH_LIMIT_BYTES)
    expect(published.isTrimmed).toBe(false)
    expect(prsDrawn(published.session)).toHaveLength(100)
    expect(prsDrawn(published.session)).toEqual(prsDrawn(session))
  })

  test('100 PRs the tab leaves out fit in the file, stay left out and keep their links', () => {
    const session = manyPrs({ isYours: false })
    const published = publishedAndRead(session)

    expect(JSON.stringify(session).length).toBeGreaterThan(PUBLISH_LIMIT_BYTES)
    expect(published.bytes).toBeLessThan(PUBLISH_LIMIT_BYTES / 10)
    expect(published.isTrimmed).toBe(false)
    expect(prsDrawn(published.session)).toEqual([])
    expect(sessionPrs(published.session)).toEqual(sessionPrs(session))
  })

  test('20 PRs with ten 5 KB comments each fit in the file and draw the same titles, quotes and replies', () => {
    const words = 'Check **this** `value` before <b>use</b>. '.repeat(130)
    const bodies = [
      `<!-- bot -->![P1 Badge](https://a.dev/p1) **Guard the read**\n\n${words}`,
      words,
      `<details>\n<summary>Why</summary>\n\n${words}</details>`,
      'Rename this.',
    ]
    const threads = Array.from({ length: 10 }, (_, n): PrThread => {
      const url = `https://github.com/acme/app/pull/1#discussion_r${n}`
      const body = bodies[n % bodies.length] ?? ''

      return {
        id: `t${n}`,
        author: 'review-bot',
        reply: { author: 'sam', body, url, at: 6 },
        isWaiting: true,
        isOutdated: false,
        isLinesChanged: false,
        path: 'src/a.ts',
        line: n,
        body,
        url,
        at: 5,
      }
    })
    const session = manyPrs({ checks: [], threads }, 20)
    const published = publishedAndRead(session)
    const commentsDrawn = (s: Session) =>
      sessionView(s, 10, 1000, NO_HOLDS).prs.drawn.flatMap(({ pr }) =>
        pr.threads.map(t => ({
          title: threadRowText(pr, t, {}, 1000).title,
          quote: clipLabel(commentParts(t.body).rest, PR_QUOTE_CHARS),
          reply: t.reply && clipLabel(readableComment(t.reply.body), PR_QUOTE_CHARS),
        })),
      )

    expect(JSON.stringify(session).length).toBeGreaterThan(PUBLISH_LIMIT_BYTES)
    expect(published.bytes).toBeLessThan(PUBLISH_LIMIT_BYTES)
    expect(published.isTrimmed).toBe(false)
    expect(commentsDrawn(published.session)).toHaveLength(200)
    expect(commentsDrawn(published.session)).toEqual(commentsDrawn(session))
  })

  test('a session over the limit leaves out the closed items no row draws in place, and says it trimmed', () => {
    const long = 'x'.repeat(1000)
    const folded = Array.from({ length: 1100 }, (_, i) => closed(`c${i}`, 50, long))
    const ledger = { ...emptySession().ledger, closed: [...folded, closed('kept', 200)] }
    const session = { ...emptySession(), ledger, shownSince: 100 }
    const text = publishedText(SOURCE, session, () => undefined)
    const envelope = JSON.parse(text)

    expect(JSON.stringify({ session }).length).toBeGreaterThan(PUBLISH_LIMIT_BYTES)
    expect(text.length).toBeLessThan(PUBLISH_LIMIT_BYTES)
    expect(envelope.trimmed).toBe(true)
    expect(envelope.session.ledger.closed.map((c: Closed) => c.id)).toEqual(['kept'])
  })
})

test('a session still over the limit after trimming is published whole and logged', () => {
  const long = 'x'.repeat(1000)
  const ledger = {
    ...emptySession().ledger,
    closed: Array.from({ length: 1100 }, (_, i) => closed(`c${i}`, 200, long)),
  }
  const logged: string[] = []
  const text = publishedText(SOURCE, { ...emptySession(), ledger, shownSince: 100 }, line => logged.push(line))

  expect(JSON.parse(text).session.ledger.closed).toHaveLength(1100)
  expect(logged).toEqual([
    `Herdr publish is over ${PUBLISH_LIMIT_BYTES} bytes after trimming, so the look cannot read it`,
  ])
})

describe('listenForHerdrPresses', () => {
  const settle = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }
  const published = JSON.stringify({ format: 1, host: 'claude-code', terminal: 't1' })

  function stream() {
    const pieces: string[] = []
    let waiting: ((piece: IteratorResult<{ text: string }>) => void) | null = null
    let isEnded = false
    const iterator: AsyncIterator<{ text: string }, unknown> = {
      next: () =>
        pieces.length > 0
          ? Promise.resolve({ done: false, value: { text: pieces.shift()! } })
          : isEnded
            ? Promise.resolve({ done: true, value: undefined })
            : new Promise(resolve => (waiting = resolve)),
      return: async () => {
        isEnded = true
        waiting?.({ done: true, value: undefined })
        return { done: true, value: undefined }
      },
    }
    const print = (text: string) =>
      waiting ? (waiting({ done: false, value: { text } }), (waiting = null)) : pieces.push(text)
    const end = () => {
      isEnded = true
      waiting?.({ done: true, value: undefined })
    }

    return { iterator, print, end }
  }

  function calls(env: (string | undefined)[], streams: Record<string, ReturnType<typeof stream>>) {
    const spawned: string[] = []
    const folders: string[] = []
    const reads: string[] = []
    const c: HerdrCalls = {
      run: async () => ({ code: 0, stdout: '', stderr: '' }),
      env: async () => env,
      write: async () => undefined,
      read: async path => (/[\\/]sessions[\\/]s1\.json$/.test(path) ? published : Promise.reject(new Error('ENOENT'))),
      list: async folder => {
        reads.push(folder)
        return [{ name: 'p.json', kind: 'file' }]
      },
      stat: async () => ({ kind: 'other', isLink: false, size: 0 }),
      spawn: (argv, options) => {
        spawned.push(argv[0]!)
        folders.push(options.cwd)
        return streams[argv[0]!]!.iterator
      },
      now: async () => 0,
      after: () => ({ cancel: () => undefined }) as unknown as Timer,
      every: () => ({ cancel: () => undefined }) as unknown as Timer,
      log: () => undefined,
      pluginRoot: '/plugin',
    }

    return { c, spawned, folders, reads }
  }

  const label = (terminal: string, value: string) =>
    JSON.stringify({ params: { type: 'labels', terminal, data: { labels: { 'inbox.press': value } } } })

  test("reads the press folder when hc events first prints and when its terminal's press label changes", async () => {
    const events = stream()
    const { c, reads } = calls([undefined, 't1', '/app', undefined], { hc: events })
    const stop = await listenForHerdrPresses(
      c,
      () => 's1',
      async () => null,
    )
    await settle()
    expect(reads).toHaveLength(1)

    events.print('{"channel":"events","seq":0,"terminals":[]}\n')
    await settle()
    expect(reads).toHaveLength(2)

    const line = label('t1', 'p1')
    events.print(line.slice(0, 20))
    await settle()
    events.print(`${line.slice(20)}\n${label('t2', 'p2')}\n${label('t1', 'p1')}\n`)
    await settle()
    expect(reads).toHaveLength(3)

    events.print(`${label('t1', 'p3')}\n`)
    await settle()
    expect(reads).toHaveLength(4)
    stop()
  })

  test("an hc whose events end before printing gives way to the next hc, each run in the root folder so it never keeps the session's folder busy", async () => {
    const empty = stream()
    const next = stream()
    const { c, spawned, folders } = calls([undefined, 't1', '/app', '/home/person'], {
      hc: empty,
      '/home/person/.local/bin/hc': next,
    })
    const stop = await listenForHerdrPresses(
      c,
      () => 's1',
      async () => null,
    )
    empty.end()
    await settle()

    expect(spawned).toEqual(['hc', '/home/person/.local/bin/hc'])
    expect(folders).toEqual(['/', '/'])
    stop()
  })

  test('a press folder the engine fails to list counts as read only when a folder above it lacks it', async () => {
    const readsAfter = async (listed: Record<string, string[]>, env = [undefined, 't1', '/app', undefined]) => {
      const { c } = calls(env, { hc: stream() })
      c.list = async folder => {
        const names = listed[folder]
        if (names === undefined) throw new Error('could not list')
        return names.map(name => ({ name, kind: 'dir' }))
      }
      c.stat = () => Promise.reject(new Error('could not stat'))
      let readCount = 0
      const stop = await listenForHerdrPresses(
        c,
        () => 's1',
        async () => null,
        () => readCount++,
      )
      await settle()
      stop()
      return readCount
    }

    expect(await readsAfter({ '/app/inbox/presses': ['s2'] })).toBe(1)
    expect(await readsAfter({ '/app/inbox': ['sessions'] })).toBe(1)
    expect(await readsAfter({ '/app/inbox/presses': ['s1'] })).toBe(0)
    expect(await readsAfter({ '/app/inbox': ['presses'] })).toBe(0)
    const onWindows = [undefined, 't1', 'C:\\app', undefined, undefined, undefined, 'C:\\Users\\x']
    expect(await readsAfter({ 'C:\\app\\inbox': ['sessions'] }, onWindows)).toBe(1)
    expect(await readsAfter({ 'C:\\app\\inbox': ['presses'] }, onWindows)).toBe(0)
  })

  test('outside an app terminal it starts nothing', async () => {
    const { c, spawned, reads } = calls([undefined, undefined, '/app', '/home/person'], {})
    await listenForHerdrPresses(
      c,
      () => 's1',
      async () => null,
    )
    await settle()

    expect([spawned, reads]).toEqual([[], []])
  })
})

test('a Herdr press older than its lifetime sends nothing, and the session names it refused with why', async () => {
  const { host: base, delivered } = fakeHost(async () => null)
  const host = {
    ...base,
    viewers: memoryViewerStores().of('s1', () => undefined),
    commands: memoryCommandStore(),
    readDurable: () => base.read(),
  }
  await host.update(
    s => recorded(CLAUDE_CODE, s, 'record', { kind: 'task', ask: 'Sign in to npm' }, 1, TOOL_FIELDS, null).state,
  )
  const [row] = (await host.read()).ledger.items
  if (!row) throw new Error('The task was not recorded.')
  const pressedAt = (await host.now()) - PRESS_LIFETIME_MS

  await startHerdrFile(
    host,
    { format: 1, id: 'p1', pressedAt, press: { action: 'explain', id: row.id }, holds: { ...HOLDS, listInput: null } },
    's1',
  )

  expect([(await host.read()).lastHerdrPress, delivered]).toEqual([
    { id: 'p1', outcome: 'refused', why: 'This press is too old to run. Nothing was sent.' },
    [],
  ])
})

test('a Herdr press is timed when the look pressed it, so the row it closed there keeps its close time', async () => {
  const { host: base } = fakeHost(async () => null)
  const host = {
    ...base,
    viewers: memoryViewerStores().of('s1', () => undefined),
    commands: memoryCommandStore(),
    readDurable: () => base.read(),
  }
  await host.update(
    s => recorded(CLAUDE_CODE, s, 'record', { kind: 'task', ask: 'Sign in to npm' }, 1, TOOL_FIELDS, null).state,
  )
  const [row] = (await host.read()).ledger.items
  if (!row) throw new Error('The task was not recorded.')
  const pressedAt = (await host.now()) - 2000

  await startHerdrFile(
    host,
    { format: 1, id: 'p1', pressedAt, press: { action: 'done', id: row.id }, holds: { ...HOLDS, listInput: null } },
    's1',
  )

  const s = await host.read()
  expect([s.lastHerdrPress, s.ledger.closed.at(-1)?.at]).toEqual([{ id: 'p1', outcome: 'applied' }, pressedAt])
})

test('a Herdr Open PR press the look opened itself reads the PRs once the host applies it', async () => {
  const { host: base, performed } = fakeHost(async () => null)
  let reads = 0
  const host = {
    ...base,
    viewers: memoryViewerStores().of('s1', () => undefined),
    commands: memoryCommandStore(),
    readDurable: () => base.read(),
    fetchPrsInBackground: () => void (reads += 1),
  }
  await host.update(s => ({
    ...s,
    ledger: { ...s.ledger, prs: [FIX_REF] },
    prViews: { ...s.prViews, views: { [FIX_REF]: BLOCKED_PR } },
  }))
  const pressedAt = await host.now()

  await startHerdrFile(
    host,
    {
      format: 1,
      id: 'p1',
      pressedAt,
      press: { action: 'pr-open', ref: FIX_REF },
      holds: { ...HOLDS, listInput: null },
      result: { error: null },
    },
    's1',
  )

  expect([(await host.read()).lastHerdrPress, performed, reads]).toEqual([{ id: 'p1', outcome: 'applied' }, [], 1])
})
