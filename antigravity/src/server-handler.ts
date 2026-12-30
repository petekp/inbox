import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

import { COMPARE_PAGE_FILE } from '../../core/domain/press-messages'
import { NEXT_BUILD_MARK } from '../../core/view/banners'
import { cachedHtmlReader } from '../../node-host/mcp-tab'
import { resolveDelegateReader } from '../../core/remote/delegate-routing'
import { asksBelowReader } from '../../core/remote/asks-below'
import { runningSessionReads } from '../../core/remote/running-sessions'
import { localStateFolder } from '../../core/remote/local-provider'
import { summaryFiles } from '../../node-host/summary-files'
import { herdrTarget } from '../../core/remote/herdr'
import { startInHerdrApp } from '../../core/remote/herdr-start'
import { pressOutcomeMap } from '../../core/remote/session-summary'
import { followHerdrPresses, followHerdrSaves, followSessionSaves } from '../../node-host/herdr-follow'
import { detachedUpdate } from '../../node-host/detached-update'
import { herdrLog } from '../../node-host/herdr-log'
import { herdrTerminal } from '../../node-host/herdr-terminal'
import { followLocalPresses } from '../../node-host/local-presses'
import { isPidRunning } from '../../node-host/pid'
import { startFiles, unrefEvery } from '../../node-host/press-files'
import { nodePreviewPages } from '../../node-host/preview-pages'
import { questionHistoryPlace } from '../../node-host/question-history'
import { run } from '../../node-host/run'
import { eachOnWrite, removeEndedSummary } from '../../node-host/summary-publish'
import { hostActivation } from './activation'
import { agyCliDir, dataDir } from './data-dir'
import { herdrOnWrite, summaryOnWrite } from './host'
import { sweepCallFolders } from './inbox-model'
import { lockWatcher, openConversations } from './presence'
import { makeServer } from './server'
import type { Handover } from './server'
import type { EventStream } from './server-terminal'
import { agyStore } from './state'
import { TAB_HTML } from './tab-page'

declare const VERSION: string
declare const SERVER_BUILD: string
declare const LOADER_BUILD: string

const dist = dirname(fileURLToPath(import.meta.url))
const pluginRoot = dirname(dist)
const env = process.env
const dir = dataDir(env)
const log = herdrLog(dir)
const agyPid = process.ppid
const target = herdrTarget(env)
const hcs = target?.kind === 'terminal' ? target.hc : ['hc']
const comparePage = join(dist, COMPARE_PAGE_FILE)

agyStore.useQuestionHistory(questionHistoryPlace(env, dir, 'antigravity', agyStore.readState))
const outcomes = pressOutcomeMap()
const summary = summaryOnWrite(env, dir, Date.now, agyPid, outcomes)
const herdr = herdrOnWrite(env, run, dir, Date.now, pluginRoot, VERSION)

/**
 * Starts `hc events` in `/` with its output read line by line, since a worktree cleanup refuses a folder while a process
 * runs in it. A command that cannot start ends its lines at once.
 */
function spawnEvents(args: string[]): EventStream {
  const [file = '', ...rest] = args
  const child = spawn(file, rest, { cwd: '/', stdio: ['ignore', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })
  child.on('error', () => lines.close())

  return {
    lines,
    stop: () => {
      lines.close()
      child.kill()
    },
  }
}

/** What the loader in `server-main.ts` gives each handler it makes. A loader from an earlier build may pass less. */
export type LoaderFacts = {
  /** When the process started. */
  startedAt: number
  /** The build of the loader that runs, which only a restart changes. */
  loaderBuild: string
  /** What the handler this one takes over from knew, null for the first. */
  handover: Handover | null
  loadError: () => string | null
  isBundleGone: () => boolean
}

/** The MCP server for this agy process. The loader makes it again whenever this module's built file changes. */
export function createHandler({ startedAt, loaderBuild, handover, loadError, isBundleGone }: LoaderFacts) {
  const isNextBuild = existsSync(join(pluginRoot, NEXT_BUILD_MARK))
  const about = () => {
    const serverLoadError = loadError()

    return {
      serverBuild: SERVER_BUILD,
      ...(isNextBuild ? { isNextBuild } : {}),
      ...(serverLoadError ? { serverLoadError } : {}),
      ...(isBundleGone() ? { isPluginFolderGone: true } : {}),
      ...(loaderBuild !== LOADER_BUILD ? { isRestartNeeded: true } : {}),
    }
  }

  const locks = lockWatcher(agyCliDir(env))
  const server = makeServer({
    dir,
    now: Date.now,
    run,
    home: env.HOME || homedir(),
    comparePage,
    onWrite: eachOnWrite(herdr, summary),
    herdrTarget: target,
    delegate: resolveDelegateReader({
      env,
      herdrTarget: target,
      run,
      stateFolder: localStateFolder(env),
      localFiles: summaryFiles(log),
    }),
    asksBelow: asksBelowReader(target, run, summaryFiles(log), localStateFolder(env)),
    runningSessions: runningSessionReads(target, run, summaryFiles(log), localStateFolder(env)),
    startUpdate: detachedUpdate(dir, env, join(dist, 'update.mjs')),
    after: (ms, fn) => {
      const timer = setTimeout(fn, ms).unref()
      return () => clearTimeout(timer)
    },
    version: VERSION,
    agyPid,
    activation: () =>
      hostActivation({ run, hc: hcs, agyPid, env, dir: join(dir, 'activation'), isRunning: isPidRunning }),
    hcs,
    spawn: spawnEvents,
    every: unrefEvery,
    previewPages: nodePreviewPages(env, 'antigravity', comparePage, log),
    followHerdrPresses: apply =>
      followHerdrPresses(env, 'antigravity', dir, apply, log, id => void agyStore.readState(dir, id).then(herdr)),
    followLocalPresses: apply =>
      followLocalPresses(
        env,
        'antigravity',
        apply,
        outcomes,
        summary && (async id => summary(await agyStore.readState(dir, id))),
        Promise.resolve(agyPid),
        log,
      ),
    followSaves: heard => followHerdrSaves(env, 'antigravity', dir, heard, log),
    followDesktopSaves: heard => followSessionSaves(dir, 'antigravity', heard, log),
    notify: msg => void process.stdout.write(`${JSON.stringify(msg)}\n`),
    herdrTerminal: herdrTerminal(env, 'antigravity', run, dir, agyPid, log),
    removeSummary: id => removeEndedSummary(env, dir, 'antigravity', id),
    sweep: () => sweepCallFolders(dir, isPidRunning),
    startInHerdr: async () => {
      if (target?.kind === 'terminal')
        await startInHerdrApp(run, startFiles, target, join(dist, 'herdr-mod'), Date.now(), text =>
          log(`agy ${VERSION}: ${text}`),
        )
    },
    conversations: () =>
      openConversations({
        run,
        pid: agyPid,
        cliDir: agyCliDir(env),
        lsof: process.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof',
      }),
    watchLocks: locks.subscribe,
    tabHtml: TAB_HTML,
    devPage: cachedHtmlReader(async () => env.INBOX_ANTIGRAVITY_TAB_HTML || null),
    startedAt,
    about,
    handover,
    log: text => log(`agy ${VERSION}: ${text}`),
  })
  const { stop } = server

  return Object.assign(server, {
    stop: () => {
      stop()
      locks.close()
    },
  })
}
