import type { ApiMessage } from 'claude-code'
import { MACHINE_LOOKUP } from '../core/domain/machine-lookup'
import { parseStatus } from '../core/domain/status'
import { answersNextGoal } from '../core/domain/status-next-goal'

const answer = (exitCode: number, stderr = '', stdout = '') => ({
  exitCode,
  stdout,
  stderr,
  isStdoutTruncated: false,
  isStderrTruncated: false,
})

export function fileCommand(argv: readonly string[], written: Record<string, string>, isMoveFailing: boolean) {
  if (argv[0] === 'chmod') {
    const operands = argv[1] === '--' ? argv.slice(3) : argv.slice(2)
    const missing = operands.find(path => !(path in written))
    return missing === undefined ? answer(0) : answer(1, `chmod: ${missing}: No such file or directory\n`)
  }
  const paths = argv.slice(argv.indexOf('--') + 1)
  const [from = '', to = ''] = paths
  if (argv[0] === 'ln') {
    const text = written[from]
    if (to in written) return answer(1, `ln: ${to}: File exists\n`)
    if (text === undefined) return answer(1, `ln: ${from}: No such file or directory\n`)
    written[to] = text
    return answer(0)
  }
  if (argv[0] === 'mv' && isMoveFailing) return answer(1, 'mv: rename failed')
  if (argv[0] === 'mv') written[to] = written[from] ?? ''
  for (const path of argv[0] === 'mv' ? [from] : paths) delete written[path]

  return answer(0)
}

export const isFileLookup = (argv: readonly string[]) => argv[0] === 'sh' && argv[3] === 'sh'

export function fileLookup(argv: readonly string[], exists: (path: string) => boolean) {
  const path = argv[4] ?? ''
  return exists(path) ? answer(0, '', `file\n${path}\nend`) : answer(3)
}

const etimeOf = (ms: number) => {
  const s = Math.floor(ms / 1000)
  const parts = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0'))

  return `${Math.floor(s / 86_400)}-${parts.join(':')}`
}

export const MACHINE = 'test-mac'

/** What the mod's look-ups of its own process and machine answer, or null for another command. */
export function ownLookup(argv: readonly string[], ownPid: number) {
  if (argv[0] !== 'sh') return null
  if (argv[2] === 'echo $PPID') return answer(0, '', `${ownPid}\n`)

  return argv[2] === MACHINE_LOOKUP ? answer(0, '', `${MACHINE}\n`) : null
}

type Processes = { endedPids: readonly number[]; psExitCode?: number; processAgeMs: number }

export function psCommand(argv: readonly string[], { endedPids, psExitCode, processAgeMs }: Processes) {
  const live = (argv[2] ?? '').split(',').filter(pid => !endedPids.includes(Number(pid)))
  const age = argv.includes('etime=') ? ` ${etimeOf(processAgeMs)}` : ''
  return answer(psExitCode ?? (live.length > 0 ? 0 : 1), '', live.map(pid => `  ${pid}${age}\n`).join(''))
}

export type ChatRow = { role: 'user' | 'assistant'; text: string; toolUses: never[] }

type Messages = { messagesHold: Promise<void> | null; transcriptRows: ChatRow[]; requestMessages: ApiMessage[] }

export async function messagesOf(world: Messages, { as }: { as?: unknown }) {
  if (as === 'api') return { value: world.requestMessages }
  const rows = world.transcriptRows
  await world.messagesHold

  return { value: rows }
}

export const withNextGoal = (text: string, prompt: string) => {
  const answer = parseStatus(text)
  const isNextGoalMissing = prompt.includes('<next-goal>') && answer !== null && !answersNextGoal(answer)

  return isNextGoalMissing ? `${text}\nGOAL: -` : text
}
