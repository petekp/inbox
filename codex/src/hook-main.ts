import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { detachedUpdate, STATUS_REFRESH } from '../../node-host/detached-update'
import { ancestorCodex } from './cli'
import { isInExecResume } from './codex-command'
import { herdrOnWrite } from './host'
import { summaryOnWrite } from './summary'
import { eachOnWrite, removeEndedSummary } from '../../node-host/summary-publish'
import { herdrLog } from '../../node-host/herdr-log'
import { herdrTerminal } from '../../node-host/herdr-terminal'
import { herdrTarget } from '../../core/remote/herdr'
import { delegateReadOf } from '../../core/remote/delegate-routing'
import { localStateFolder } from '../../core/remote/local-provider'
import { summaryFiles } from '../../node-host/summary-files'
import { openPanelBeside } from '../../node-host/herdr-panel'
import { IN_SHARED_DAEMON, OUTSIDE_HERDR } from './inbox-command'
import { isUnderSharedDaemon, withoutSharedTerminal } from './shared-daemon'
import { handleHook } from './hook'
import { turnRunner } from './lost-turn'
import { waitingOnWrite } from './waiting-mark'
import type { HookInput } from './hook-input'
import { dataDir } from './data-dir'
import { run } from '../../node-host/run'
import { readState, useQuestionHistory } from './state'
import { questionHistoryPlace } from '../../node-host/question-history'

async function main() {
  let raw = ''
  for await (const chunk of process.stdin) raw += chunk
  const dist = dirname(fileURLToPath(import.meta.url))
  const dir = dataDir(process.env, dirname(dist))
  const isInSharedDaemon = await withoutSharedTerminal(process.env, run, process.ppid, herdrLog(dir))
  useQuestionHistory(questionHistoryPlace(process.env, dir, 'codex', readState))
  const startUpdate = detachedUpdate(dir, process.env, join(dist, 'update.mjs'))
  const input = JSON.parse(raw) as HookInput
  const isStartOrEnd = ['SessionStart', 'SessionEnd'].includes(input.hook_event_name)
  const codexPid = isStartOrEnd ? ((await ancestorCodex(run, process.ppid))?.pid ?? null) : null
  const out = await handleHook(input, {
    dir,
    env: process.env,
    now: Date.now,
    isInExecResume: () => isInExecResume(run, process.ppid),
    turnRunner: () => turnRunner(run, process.ppid),
    startUpdate: id => startUpdate(id),
    startStatusRefresh: id => startUpdate(id, STATUS_REFRESH),
    onWrite: eachOnWrite(
      herdrOnWrite(process.env, run, dir, Date.now),
      summaryOnWrite(process.env, dir, Date.now, codexPid),
      waitingOnWrite(dir),
    ),
    herdrTerminal: herdrTerminal(process.env, 'codex', run, dir, codexPid, herdrLog(dir)),
    openPanel: async () => {
      // A daemon started outside Herdr has no terminal to strip, and still runs threads typed in Herdr.
      const isInDaemon =
        isInSharedDaemon ||
        (herdrTarget(process.env) === null && (await isUnderSharedDaemon(process.ppid, run).catch(() => false)))
      return openPanelBeside(process.env, run, isInDaemon ? IN_SHARED_DAEMON : OUTSIDE_HERDR)
    },
    removeSummary: id => removeEndedSummary(process.env, dir, 'codex', id),
    delegate: delegateReadOf({
      env: process.env,
      herdrTarget: herdrTarget(process.env),
      run,
      stateFolder: localStateFolder(process.env),
      localFiles: summaryFiles(herdrLog(dir)),
    }),
    run,
    parentPid: process.ppid,
  })
  if (out) process.stdout.write(JSON.stringify(out))
}

main().catch(() => process.exit(0))
