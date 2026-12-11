import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { delegateReader } from '../../core/remote/hc-terminals'
import { herdrTarget } from '../../core/remote/herdr'
import { NEXT_BUILD_MARK } from '../../core/view/banners'
import { STATUS_REFRESH } from '../../node-host/detached-update'
import { questionHistoryPlace } from '../../node-host/question-history'
import { run } from '../../node-host/run'
import { nodeStatusRecords } from '../../node-host/status-record-files'
import { eachOnWrite } from '../../node-host/summary-publish'
import { herdrLog } from '../../node-host/herdr-log'
import { agyCliDir, dataDir, modelGeminiDir } from './data-dir'
import { herdrOnWrite, summaryOnWrite } from './host'
import { acpAsk, callCliDir, prepareGeminiDir } from './inbox-model'
import { modelConversations } from './model-conversations'
import { agyStore } from './state'
import { refreshStatus, runUpdates } from './update'

declare const VERSION: string

/** `update.mjs <sessionId>` runs the session's updates, and `update.mjs <sessionId> status-refresh` its mid-turn Status call. */
async function main() {
  const sessionId = process.argv[2] ?? ''
  const isStatusRefresh = process.argv[3] === STATUS_REFRESH
  const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)))
  const dir = dataDir(process.env)
  agyStore.useQuestionHistory(questionHistoryPlace(process.env, dir, 'antigravity', agyStore.readState))
  const { agyPath } = await agyStore.readState(dir, sessionId)
  const geminiDir = modelGeminiDir(dir)
  const workDir = join(dir, 'model', 'work')
  await prepareGeminiDir(geminiDir, agyCliDir(process.env))
  await mkdir(workDir, { recursive: true })
  const ask = acpAsk({
    agy: agyPath ?? 'agy',
    geminiDir,
    cliDir: callCliDir(geminiDir),
    workDir,
    env: process.env,
    conversations: modelConversations(dir),
  })
  const onWrite = eachOnWrite(
    herdrOnWrite(process.env, run, dir, Date.now, pluginRoot, VERSION),
    summaryOnWrite(process.env, dir, Date.now, null),
  )
  const isNextBuild = existsSync(join(pluginRoot, NEXT_BUILD_MARK))
  const records = isNextBuild ? nodeStatusRecords('antigravity', dir, sessionId) : undefined
  if (isStatusRefresh) await refreshStatus(dir, sessionId, ask, Date.now, onWrite, records)
  else {
    const delegate = delegateReader(herdrTarget(process.env), run)
    await runUpdates(dir, sessionId, ask, Date.now, onWrite, records, delegate, versioned)
  }
}

const versioned = (text: string) => herdrLog(dataDir(process.env))(`agy ${VERSION}: ${text}`)
/** How long a failed update waits for its log line to be written before it exits. */
const LOG_WAIT_MS = 500

main().catch((err: unknown) => {
  versioned(`update failed: ${err instanceof Error ? err.message : String(err)}`)
  setTimeout(() => process.exit(0), LOG_WAIT_MS)
})
