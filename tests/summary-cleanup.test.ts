import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { createLocalProvider, localSummariesFolder, removeSummaryIfUnchanged } from '../core/remote/local-provider'
import { writeSessionSummary, type SummaryFiles } from '../core/remote/session-summary'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import { memoryFiles, sampleSummary } from './memory-summary-files'

describe('summary cleanup', () => {
  test('a summary rewritten while its old process is checked stays, for both the reader and a writer pruning ended processes', async () => {
    const stateDir = '/state'
    const resumedPath = `${localSummariesFolder(stateDir)}/claude-code-22222222.json`
    const setup = () => {
      const mem = memoryFiles(new Set([101]))
      mem.data.set(resumedPath, JSON.stringify(sampleSummary('22222222', 202, 1_000)))
      const livePids = async (pids: number[]) => {
        mem.data.set(resumedPath, JSON.stringify(sampleSummary('22222222', 303, 2_000)))
        return new Set(pids.filter(p => p === 101))
      }
      const pidOnDisk = () => JSON.parse(mem.data.get(resumedPath) ?? 'null')?.pid
      return { mem, files: { ...mem.files, livePids }, pidOnDisk }
    }

    const reader = setup()
    await createLocalProvider({ files: reader.files, stateFolder: stateDir }).list()
    expect(reader.pidOnDisk()).toBe(303)

    const writer = setup()
    const summaryFiles: SummaryFiles = {
      ...writer.files,
      removeFiles: async paths => void (await Promise.all(paths.map(writer.mem.files.remove))),
      removeEmptyFolder: async () => undefined,
      log: () => undefined,
    }
    const source = {
      client: 'claude-code' as const,
      sessionId: '11111111',
      agent: 'Claude',
      projectFolder: '/repo/app',
      remoteActions: [],
      openDialog: null,
      env: {},
    }
    const session = emptySession()
    const view = sessionView(session, 3_000, 5_000, NO_HOLDS)
    expect(await writeSessionSummary(summaryFiles, stateDir, source, session, view, 3_000, 101)).toBe(true)
    expect(writer.pidOnDisk()).toBe(303)
    expect([...writer.mem.data.keys()].filter(k => k.endsWith('.tmp'))).toEqual([])
  })

  test('cleanup never puts a moved summary back over a newer one, and puts back one it could not read', async () => {
    const path = `${localSummariesFolder('/state')}/claude-code-22222222.json`
    const ended = JSON.stringify(sampleSummary('22222222', 202, 1_000))
    const resumed = JSON.stringify(sampleSummary('22222222', 303, 2_000))
    const newest = JSON.stringify(sampleSummary('22222222', 404, 3_000))
    const temporaryFiles = (data: Map<string, string>) => [...data.keys()].filter(k => k.endsWith('.tmp'))

    const raced = memoryFiles(new Set())
    raced.data.set(path, resumed)
    let isNewestWritten = false
    const writeNewestFirst =
      <A extends unknown[], R>(call: (from: string, to: string, ...rest: A) => R) =>
      (from: string, to: string, ...rest: A) => {
        if (to === path && !isNewestWritten) raced.data.set(path, newest)
        isNewestWritten ||= to === path
        return call(from, to, ...rest)
      }
    const racedFiles = {
      ...raced.files,
      move: writeNewestFirst(raced.files.move),
      moveNoReplace: writeNewestFirst(raced.files.moveNoReplace),
    }
    await removeSummaryIfUnchanged(racedFiles, path, ended, 5_000)
    expect(raced.data.get(path)).toBe(newest)
    expect(temporaryFiles(raced.data)).toEqual([])

    const overlapped = memoryFiles(new Set())
    overlapped.data.set(path, newest)
    let isOlderPutBack = false
    const olderPutBackFirst = {
      ...overlapped.files,
      moveNoReplace: async (from: string, to: string) => {
        if (!isOlderPutBack) overlapped.data.set(path, resumed)
        isOlderPutBack = true
        return overlapped.files.moveNoReplace(from, to)
      },
    }
    await removeSummaryIfUnchanged(olderPutBackFirst, path, ended, 5_000)
    expect(overlapped.data.get(path)).toBe(newest)
    expect(temporaryFiles(overlapped.data)).toEqual([])

    const unreadWriter = memoryFiles(new Set())
    unreadWriter.data.set(path, resumed)
    let isNextReadFailing = false
    const newestUnreadOnce = {
      ...unreadWriter.files,
      moveNoReplace: async (from: string, to: string) => {
        if (!isNextReadFailing) unreadWriter.data.set(path, newest)
        isNextReadFailing = true
        return unreadWriter.files.moveNoReplace(from, to)
      },
      read: async (at: string) => {
        if (isNextReadFailing) {
          isNextReadFailing = false
          throw new Error('EMFILE')
        }
        return unreadWriter.files.read(at)
      },
    }
    await removeSummaryIfUnchanged(newestUnreadOnce, path, ended, 5_000)
    expect(unreadWriter.data.get(path)).toBe(newest)
    expect(temporaryFiles(unreadWriter.data)).toEqual([])

    const unreadable = memoryFiles(new Set())
    unreadable.data.set(path, resumed)
    const failingRead = async (at: string) => {
      if (at.endsWith('.tmp')) throw new Error('EIO')
      return unreadable.files.read(at)
    }
    await removeSummaryIfUnchanged({ ...unreadable.files, read: failingRead }, path, ended, 5_000)
    expect(unreadable.data.get(path)).toBe(resumed)
  })
})
