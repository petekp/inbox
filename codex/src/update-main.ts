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
import { delegateReader } from '../../core/remote/hc-terminals'
import { herdrTarget } from '../../core/remote/herdr'
import { codexAsk, refreshStatus, runUpdates } from './update'
import { nodeStatusRecords } from '../../node-host/status-record-files'
import { STATUS_REFRESH } from '../../node-host/detached-update'

async function main() {
  const sessionId = process.argv[2] ?? ''
  const isStatusRefresh = process.argv[3] === STATUS_REFRESH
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
  if (isStatusRefresh) await refreshStatus(dir, sessionId, ask, Date.now, onWrite, records)
  else await runUpdates(dir, sessionId, ask, Date.now, onWrite, records, delegateReader(herdrTarget(process.env), run))
}

main().catch(() => process.exit(0))
