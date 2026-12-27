import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { herdrTarget } from '../../core/remote/herdr'
import { delegateReadOf } from '../../core/remote/delegate-routing'
import { localStateFolder } from '../../core/remote/local-provider'
import { summaryFiles } from '../../node-host/summary-files'
import { detachedUpdate } from '../../node-host/detached-update'
import { herdrLog } from '../../node-host/herdr-log'
import { herdrTerminal } from '../../node-host/herdr-terminal'
import { openPanelIn } from '../../node-host/herdr-panel'
import { isPidRunning } from '../../node-host/pid'
import { questionHistoryPlace } from '../../node-host/question-history'
import { run } from '../../node-host/run'
import { eachOnWrite, removeEndedSummary } from '../../node-host/summary-publish'
import { hostActivation } from './activation'
import { agyCliDir, dataDir } from './data-dir'
import { handleHook } from './hook'
import { herdrOnWrite, summaryOnWrite } from './host'
import { agyStore } from './state'

declare const VERSION: string

async function main() {
  let stdin = ''
  for await (const chunk of process.stdin) stdin += chunk
  const dist = dirname(fileURLToPath(import.meta.url))
  const pluginRoot = dirname(dist)
  const env = process.env
  const dir = dataDir(env)
  const log = herdrLog(dir)
  const agyPid = process.ppid
  const target = herdrTarget(env)
  const hcs = target?.kind === 'terminal' ? target.hc : ['hc']
  agyStore.useQuestionHistory(questionHistoryPlace(env, dir, 'antigravity', agyStore.readState))
  const startUpdate = detachedUpdate(dir, env, join(dist, 'update.mjs'))
  const out = await handleHook(stdin, {
    herdrTarget: target,
    isRunning: isPidRunning,
    cliDir: agyCliDir(env),
    dir,
    now: Date.now,
    processStartedAt: performance.timeOrigin,
    run,
    activation: () =>
      hostActivation({ run, hc: hcs, agyPid, env, dir: join(dir, 'activation'), isRunning: isPidRunning }),
    startUpdate,
    onWrite: eachOnWrite(
      herdrOnWrite(env, run, dir, Date.now, pluginRoot, VERSION),
      summaryOnWrite(env, dir, Date.now, agyPid, null),
    ),
    herdrTerminal: herdrTerminal(env, 'antigravity', run, dir, agyPid, log),
    openPanel: () => openPanelIn(run, target, "Couldn't open the inbox: agy runs outside a Herdr app terminal."),
    removeSummary: id => removeEndedSummary(env, dir, 'antigravity', id),
    delegate: delegateReadOf({
      env,
      herdrTarget: target,
      run,
      stateFolder: localStateFolder(env),
      localFiles: summaryFiles(log),
    }),
    log: text => log(`agy ${VERSION}: ${text}`),
  }).catch((err: unknown) => {
    log(`agy ${VERSION}: hook failed: ${err instanceof Error ? err.message : String(err)}`)
    return {}
  })
  process.stdout.write(JSON.stringify(out))
}

main().catch(() => process.stdout.write('{}'))
