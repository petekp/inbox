import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { findCli } from './cli'
import { dataDir } from './data-dir'
import { herdrOnWrite } from './host'
import { summaryOnWrite } from './summary'
import { eachOnWrite } from '../../node-host/summary-publish'
import { readState, useQuestionHistory } from './state'
import { questionHistoryPlace } from '../../node-host/question-history'
import { run } from '../../node-host/run'
import { NEXT_BUILD_MARK } from '../../core/view/banners'
import { resolveDelegateReader } from '../../core/remote/delegate-routing'
import { sessionsBelowReads } from '../../core/remote/asks-below'
import { localStateFolder } from '../../core/remote/local-provider'
import { summaryFiles } from '../../node-host/summary-files'
import { herdrTarget } from '../../core/remote/herdr'
import { codexAsk, refreshStatus, runUpdates, tellAway } from './update'
import { nodeStatusRecords } from '../../node-host/status-record-files'
import { AWAY_CALL, STATUS_REFRESH } from '../../node-host/detached-update'
import { nodePreviewPages } from '../../node-host/preview-pages'
import { herdrLog } from '../../node-host/herdr-log'
import { sessionPreviews } from '../../core/runtime/preview-pages'
import { COMPARE_PAGE_FILE } from '../../core/domain/press-messages'

async function main() {
  const sessionId = process.argv[2] ?? ''
  const mode = process.argv[3]
  const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)))
  const dir = dataDir(process.env, pluginRoot)
  useQuestionHistory(questionHistoryPlace(process.env, dir, 'codex', readState))
  const { cliPath } = await readState(dir, sessionId)
  const cli = cliPath ?? (await findCli(process.env, run, process.ppid))
  const personHome = process.env.CODEX_HOME || join(homedir(), '.codex')
  const ask = codexAsk(run, cli, dir, personHome)
  const onWrite = eachOnWrite(
    herdrOnWrite(process.env, run, dir, Date.now),
    summaryOnWrite(process.env, dir, Date.now, null),
  )
  const records = existsSync(join(pluginRoot, NEXT_BUILD_MARK)) ? nodeStatusRecords('codex', dir, sessionId) : undefined
  if (mode === STATUS_REFRESH) await refreshStatus(dir, sessionId, ask, Date.now, onWrite, records)
  else if (mode === AWAY_CALL) await tellAway(dir, sessionId, ask, Date.now, onWrite)
  else {
    const delegate = resolveDelegateReader({
      env: process.env,
      herdrTarget: herdrTarget(process.env),
      run,
      stateFolder: localStateFolder(process.env),
      localFiles: summaryFiles(() => undefined),
    })
    const sessionsBelow = sessionsBelowReads(
      herdrTarget(process.env),
      run,
      summaryFiles(() => undefined),
      localStateFolder(process.env),
    )
    const pages = nodePreviewPages(
      process.env,
      'codex',
      join(dirname(fileURLToPath(import.meta.url)), COMPARE_PAGE_FILE),
      herdrLog(dir),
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
      sessionsBelow,
      previews,
    )
  }
}

main().catch(() => process.exit(0))
