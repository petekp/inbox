import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadSavedDrafts } from '../client-recovery'
import { diskStorage, storeDraftsNow } from './pending-storage'

const SESSION = 'a'.repeat(64)
const draft = (row: string, text: string, revision = 1) => ({
  ...{ id: `${SESSION}:${row}`, session: SESSION, row, key: 'b'.repeat(64), title: row },
  ...{ version: '', start: '', text, revision },
})
type Draft = ReturnType<typeof draft>

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'inbox-draft-tabs-'))
  jest.useFakeTimers()
  jest.setSystemTime(1_800_000_000_000)
})

afterEach(async () => {
  jest.useRealTimers()
  await rm(root, { recursive: true, force: true })
})

async function openTab() {
  const storage = diskStorage(root)
  const load = () => loadSavedDrafts(storage, async () => ({ entries: [] }))
  const opened = await load()

  return {
    opened,
    readAgain: load,
    save: (...drafts: Draft[]) => {
      jest.setSystemTime(Date.now() + 1000)

      return storeDraftsNow(storage, drafts)
    },
    failToSave: async (...drafts: Draft[]) => {
      jest.setSystemTime(Date.now() + 1000)
      const write = storage.fs.atomicWriteFile
      storage.fs.atomicWriteFile = () => Promise.reject(new Error('The device is full.'))
      await expect(storeDraftsNow(storage, drafts)).rejects.toThrow('full')
      storage.fs.atomicWriteFile = write
    },
  }
}

const savedWords = async () => (await openTab()).opened.map(d => d.text).sort()

test('a save tried again leaves the words that another tab saved since', async () => {
  const first = await openTab()
  const second = await openTab()
  await first.failToSave(draft('i1', 'Use plan A'))
  await second.save(draft('i1', 'Use plan B, from Monday'), draft('i2', 'Second'))
  await first.readAgain()
  await first.save(draft('i1', 'Use plan A'))
  expect(await savedWords()).toEqual(['Second', 'Use plan B, from Monday'])
  await first.save(draft('i1', 'Use plan A now', 2))
  expect(await savedWords()).toEqual(['Second', 'Use plan A now'])
})

test('a save tried again takes the place of words that another tab saved before', async () => {
  const first = await openTab()
  const second = await openTab()
  await second.save(draft('i1', 'Use plan B'))
  await first.failToSave(draft('i1', 'Use plan A'))
  await first.save(draft('i1', 'Use plan A'))
  expect(await savedWords()).toEqual(['Use plan A'])
})

test('a save on one row keeps what another tab typed on the others', async () => {
  await (await openTab()).save(draft('i1', 'First'), draft('i2', 'Second'))
  const first = await openTab()
  const second = await openTab()
  await second.save(draft('i1', 'First, edited', 2), draft('i2', 'Second'), draft('i3', 'Third'))
  await first.save(draft('i1', 'First'), draft('i2', 'Second, edited', 2))
  expect(await savedWords()).toEqual(['First, edited', 'Second, edited', 'Third'])
})

test('a reply sent or discarded in a tab leaves the device, unless another tab changed it since', async () => {
  await (await openTab()).save(draft('i1', 'First'), draft('i2', 'Second'))
  const first = await openTab()
  const second = await openTab()
  await second.save(draft('i1', 'First'), draft('i2', 'Second, edited', 2))
  await first.save()
  expect(await savedWords()).toEqual(['Second, edited'])
})

test('a field opened blank does not clear the words that another tab saved', async () => {
  const first = await openTab()
  const second = await openTab()
  await second.save(draft('i1', 'Use plan B'))
  await first.save(draft('i1', '', 0))
  expect(await savedWords()).toEqual(['Use plan B'])
  const third = await openTab()
  await third.save(draft('i1', '', 2))
  expect(await savedWords()).toEqual([''])
})

test('a field opened blank on a reply discarded here does not clear the words that another tab saved', async () => {
  const first = await openTab()
  const second = await openTab()
  await first.save(draft('i1', 'Use plan A'))
  await first.save()
  await second.save(draft('i1', 'Use plan B'))
  await first.save(draft('i1', '', 0))
  expect(await savedWords()).toEqual(['Use plan B'])
})

test('words typed after the clock went back are kept', async () => {
  const tab = await openTab()
  await tab.save(draft('i1', 'Use plan A'))
  jest.setSystemTime(Date.now() - 3_600_000)
  await tab.save(draft('i1', 'Use plan A, from Monday', 2))
  expect(await savedWords()).toEqual(['Use plan A, from Monday'])
  const later = await openTab()
  await later.save(draft('i1', 'Use plan C', 3))
  expect(await savedWords()).toEqual(['Use plan C'])
})

test('a tab whose clock is behind keeps the words typed there last', async () => {
  const slept = await openTab()
  const second = await openTab()
  await second.save(draft('i1', 'Use plan A'))
  const now = Date.now()
  jest.setSystemTime(now - 28_800_000)
  await slept.save(draft('i1', 'Use plan B'))
  expect(await savedWords()).toEqual(['Use plan B'])
  jest.setSystemTime(now)
  await second.save()
  await second.save(draft('i2', 'Second'))
  jest.setSystemTime(now - 28_800_000)
  await slept.save(draft('i1', 'Use plan C', 2))
  jest.setSystemTime(now)
  await second.save(draft('i2', 'Second, edited', 2))
  expect(await savedWords()).toEqual(['Second, edited', 'Use plan C'])
})

test('words that a field opens with, or that a failed send puts back, do not replace those another tab saved', async () => {
  const first = await openTab()
  const second = await openTab()
  await first.save(draft('i1', 'Use plan A'))
  await first.save(draft('i1', '', 2))
  await second.save({ ...draft('goal', 'Ship in May'), start: 'Ship' }, draft('i1', 'Use plan B'))
  await first.save({ ...draft('goal', 'Ship', 0), start: 'Ship' }, draft('i1', 'Use plan A', 2))
  expect(await savedWords()).toEqual(['Ship in May', 'Use plan B'])
})

test('a reply sent or discarded in a tab stays gone after another tab writes its old copy back', async () => {
  await (await openTab()).save(draft('i1', 'Use plan A'))
  const first = await openTab()
  const second = await openTab()
  await second.save()
  await first.save(draft('i1', 'Use plan A'), draft('i2', 'Second'))
  await second.save(draft('i3', 'Third'))
  expect(await savedWords()).toEqual(['Second', 'Third'])
})

test('a tab whose clock is behind keeps the words typed there after a discard', async () => {
  const slept = await openTab()
  const second = await openTab()
  await second.save(draft('i1', 'Use plan A'))
  const now = Date.now()
  jest.setSystemTime(now - 28_800_000)
  await slept.save(draft('i1', 'Use plan B'))
  await slept.save()
  await slept.save(draft('i1', 'Use plan C'))
  jest.setSystemTime(now)
  await second.save(draft('i1', 'Use plan A'), draft('i2', 'Second'))
  expect(await savedWords()).toEqual(['Second', 'Use plan C'])
})

test('a field opened again with the words it starts with does not replace those another tab saved', async () => {
  const goal = (text: string, revision: number) => ({ ...draft('goal', text, revision), start: 'Ship' })
  const first = await openTab()
  const second = await openTab()
  await first.save({ ...draft('goal', '', 2), start: '' })
  await second.save(goal('Ship in May', 1))
  await first.save(goal('Ship', 3))
  expect(await savedWords()).toEqual(['Ship in May'])
})

test('a field opened blank on a reply discarded here leaves the words of a tab whose clock is behind', async () => {
  const first = await openTab()
  const slept = await openTab()
  await first.save(draft('i1', 'Use plan A'))
  await first.save()
  const now = Date.now()
  jest.setSystemTime(now - 28_800_000)
  await slept.save(draft('i1', 'Use plan C'))
  jest.setSystemTime(now)
  await first.save(draft('i1', '', 0))
  expect(await savedWords()).toEqual(['Use plan C'])
})
