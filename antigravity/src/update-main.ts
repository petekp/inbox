import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveDelegateReader } from '../../core/remote/delegate-routing'
import { sessionsBelowReads } from '../../core/remote/asks-below'
import { localStateFolder } from '../../core/remote/local-provider'
import { summaryFiles } from '../../node-host/summary-files'
import { herdrTarget } from '../../core/remote/herdr'
import { NEXT_BUILD_MARK } from '../../core/view/banners'
import { AWAY_CALL, STATUS_REFRESH } from '../../node-host/detached-update'
import { nodePreviewPages } from '../../node-host/preview-pages'
import { sessionPreviews } from '../../core/runtime/preview-pages'
import { COMPARE_PAGE_FILE } from '../../core/domain/press-messages'
import { questionHistoryPlace } from '../../node-host/question-history'
import { run } from '../../node-host/run'
import { nodeStatusRecords } from '../../node-host/status-record-files'
import { eachOnWrite } from '../../node-host/summary-publish'
import { herdrLog } from '../../node-host/herdr-log'
import { agyCliDir, dataDir } from './data-dir'
import { herdrOnWrite, summaryOnWrite } from './host'
import { acpAsk } from './inbox-model'
import { agyStore } from './state'
import { refreshStatus, runUpdates, tellAway } from './update'

declare const VERSION: string

function resolveAgyBinary(agyPath: string | null): string {
  if (agyPath) return agyPath
  const pathDirs = (process.env.PATH ?? '').split(':').filter(Boolean)
  for (const d of pathDirs) {
    const candidate = join(d, 'agy')
    if (existsSync(candidate)) return candidate
  }
  const local = join(process.env.HOME || homedir(), '.local', 'bin', 'agy')

  return existsSync(local) ? local : 'agy'
}

/**
 * `update.mjs <sessionId>` runs the session's updates, `update.mjs <sessionId> status-refresh` its mid-turn Status call,
 * and `update.mjs <sessionId> away` the call that tells the person what changed while they were away.
 */
async function main() {
  const sessionId = process.argv[2] ?? ''
  const mode = process.argv[3]
  const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)))
  const dir = dataDir(process.env)
  agyStore.useQuestionHistory(questionHistoryPlace(process.env, dir, 'antigravity', agyStore.readState))
  const { agyPath } = await agyStore.readState(dir, sessionId)
  const ask = acpAsk({ agy: resolveAgyBinary(agyPath), dir, personCliDir: agyCliDir(process.env), env: process.env })
  const onWrite = eachOnWrite(
    herdrOnWrite(process.env, run, dir, Date.now, pluginRoot, VERSION),
    summaryOnWrite(process.env, dir, Date.now, null),
  )
  const isNextBuild = existsSync(join(pluginRoot, NEXT_BUILD_MARK))
  const records = isNextBuild ? nodeStatusRecords('antigravity', dir, sessionId) : undefined
  if (mode === STATUS_REFRESH) await refreshStatus(dir, sessionId, ask, Date.now, onWrite, records)
  else if (mode === AWAY_CALL) await tellAway(dir, sessionId, ask, Date.now, onWrite)
  else {
    const target = herdrTarget(process.env)
    const stateFolder = localStateFolder(process.env)
    const delegate = resolveDelegateReader({
      env: process.env,
      herdrTarget: target,
      run,
      stateFolder,
      localFiles: summaryFiles(versioned),
    })
    const sessionsBelow = sessionsBelowReads(target, run, summaryFiles(versioned), stateFolder)
    const pages = nodePreviewPages(
      process.env,
      'antigravity',
      join(dirname(fileURLToPath(import.meta.url)), COMPARE_PAGE_FILE),
      versioned,
    )
    const previews = sessionPreviews(pages, sessionId)
    await runUpdates(
      dir,
      sessionId,
      ask,
      Date.now,
      onWrite,
      records,
      () => delegate(sessionId),
      versioned,
      sessionsBelow,
      previews,
    )
  }
}

const versioned = (text: string) => herdrLog(dataDir(process.env))(`agy ${VERSION}: ${text}`)
const LOG_WAIT_MS = 500

main().catch((err: unknown) => {
  versioned(`update failed: ${err instanceof Error ? err.message : String(err)}`)
  setTimeout(() => process.exit(0), LOG_WAIT_MS)
})
