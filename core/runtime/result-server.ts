import { GOAL_RESULT_ID, NOTHING_ANSWERS } from '../domain/goal-result'
import { ANSWER_ARGV, isAnswered } from '../domain/open-targets'
import type { RowPress } from '../domain/presses'
import type { PressFile } from '../remote/herdr-press-file'
import { resultPressEffect } from '../view/goal-result-press'
import type { PrPress } from '../view/pr-press'
import type { Session } from '../../types'
import type { SessionHost } from './session-host'

type Asked = { press: RowPress | PrPress; ran: PressFile['result'] }

/**
 * `asked`, or the press that asks the agent to start the server again when `asked` opens what a met goal made and
 * nothing answers there. `asked.ran` says so itself when a look ran the open.
 */
export async function withServerStarted<S extends Session>(
  host: Pick<SessionHost<S>, 'read' | 'gh'>,
  asked: Asked,
): Promise<Asked> {
  const { press, ran } = asked
  if (press.action !== 'open-result') return asked
  const start: Asked = { press: { action: 'start-result', id: GOAL_RESULT_ID }, ran: undefined }
  if (ran) return ran.error === NOTHING_ANSWERS ? start : asked
  const s = await host.read()
  const effect = resultPressEffect(s.ledger.overview, press)
  if (effect?.kind !== 'open' || !effect.needsServer) return asked
  const [bin = '', ...args] = ANSWER_ARGV(effect.target)
  const { exitCode, stdout } = await host.gh.run(s, bin, () => undefined)(args)

  return isAnswered(exitCode, stdout) ? asked : start
}
