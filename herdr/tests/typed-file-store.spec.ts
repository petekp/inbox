import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { herdrIo } from '../src/io'
import { TYPED_KEEP_MS, TypedFiles, typedFileName } from '../src/typed-files'
import { now } from './agents'
import { calls, filesKept, folder, onFreshDisk, textAt, until } from './typed-disk'

const ROW = 'd13'
const OTHER_ROW = 'd11'
const WORDS = 'Numbers only please'
const DAY_MS = 24 * 60 * 60_000

onFreshDisk()

const placeAt = (home: string) => ({ appHome: () => home }) as never
const HERE_ENTRY = { machine: null, sessionId: 's1', place: placeAt('/app'), ended: false }
const drafts = (rows: Record<string, string>) => ({
  drafts: Object.fromEntries(Object.entries(rows).map(([row, text]) => [row, { text, since: 1 }])),
  sent: {},
})

test('two apps that save words on different rows of one session keep both', async () => {
  const [one, two] = [new TypedFiles(herdrIo(calls).typedIo), new TypedFiles(herdrIo(calls).typedIo)]
  await Promise.all([one.read(HERE_ENTRY), two.read(HERE_ENTRY)])
  one.at(HERE_ENTRY).typed = drafts({ [ROW]: WORDS })
  await one.saveNow([HERE_ENTRY])
  two.at(HERE_ENTRY).typed = drafts({ [OTHER_ROW]: 'Ship it' })
  await two.saveNow([HERE_ENTRY])

  const fresh = new TypedFiles(herdrIo(calls).typedIo)
  await fresh.read(HERE_ENTRY)
  expect(fresh.at(HERE_ENTRY).typed).toEqual(drafts({ [ROW]: WORDS, [OTHER_ROW]: 'Ship it' }))
})

test('a save that another save of the same app overtook ends once its own words are in the file', async () => {
  let writes = 0
  let last: Promise<unknown> = Promise.resolve()
  const writeTextFile: typeof calls.writeTextFile = (...file) => {
    writes += 1
    const isLater = writes > 2
    const turn = last.then(() => (isLater ? Bun.sleep(50) : until(() => writes >= 2)))
    const write = turn.then(() => calls.writeTextFile(...file))
    last = write.catch(() => null)
    return write
  }
  const files = new TypedFiles(herdrIo({ ...calls, writeTextFile }).typedIo)
  await files.read(HERE_ENTRY)
  files.at(HERE_ENTRY).typed = drafts({ [ROW]: 'Numbers' })
  const first = files.saveNow([HERE_ENTRY])
  await until(() => writes === 1)
  files.at(HERE_ENTRY).typed = drafts({ [ROW]: WORDS })
  await files.saveNow([HERE_ENTRY])
  expect(await textAt(join(folder(), 's1.json'))).toContain(WORDS)
  await first
})

test('sessions with one id on two machines, or under two app homes, have files of their own', () => {
  const names = [null, 'box-2', 'box-3'].flatMap(machine =>
    ['/app', '/remote'].map(home => typedFileName({ machine, sessionId: 's1', place: placeAt(home) })),
  )
  expect(new Set(names).size).toBe(5)
  expect(names.every(name => !name.includes('/') && name.endsWith('.json'))).toBe(true)
})

test('words of a session last seen running 30 days ago are deleted, and those of a running one stay', async () => {
  const files = new TypedFiles(herdrIo(calls).typedIo)
  const gone = { ...HERE_ENTRY, sessionId: 's-gone' }
  for (const session of [HERE_ENTRY, gone]) {
    await files.read(session)
    files.at(session).typed = drafts({ [ROW]: WORDS })
  }
  await files.saveNow([HERE_ENTRY, gone])
  const tidy = async (at: number) => {
    const work: Promise<unknown>[] = []
    const cx = { notify() {}, spawn: (run: (cx: never) => Promise<unknown>) => void work.push(run(cx as never)) }
    files.tidy([HERE_ENTRY], cx as never, at)
    await Promise.all(work)
  }

  await tidy(now() + TYPED_KEEP_MS - DAY_MS)
  expect(await filesKept()).toHaveLength(2)
  await tidy(now() + TYPED_KEEP_MS + DAY_MS)
  expect(await filesKept()).toEqual(['s1.json'])
})

test('a file another version wrote is neither overwritten nor deleted before its 30 days', async () => {
  const newer = JSON.stringify({ format: 2, words: 'Ship it' })
  const files = new TypedFiles(herdrIo(calls).typedIo)
  await files.read(HERE_ENTRY)
  files.at(HERE_ENTRY).typed = drafts({ [ROW]: WORDS })
  await files.saveNow([HERE_ENTRY])
  const path = join(folder(), 's1.json')
  await writeFile(path, newer)

  const fresh = new TypedFiles(herdrIo(calls).typedIo)
  await fresh.read(HERE_ENTRY)
  fresh.at(HERE_ENTRY).typed = drafts({ [ROW]: WORDS })
  await fresh.saveNow([HERE_ENTRY])
  const work: Promise<unknown>[] = []
  const cx = { notify() {}, spawn: (run: (cx: never) => Promise<unknown>) => void work.push(run(cx as never)) }
  fresh.tidy([], cx as never, Date.now() + DAY_MS)
  await Promise.all(work)
  expect(await textAt(path)).toBe(newer)
})
