import type { Dialog } from '../../types'
import type { Mod } from './mod-ports'
import { askedCalls, callKey } from './mod-records'
import { claudeAsk } from '../../core/domain/claude-tool-words'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import { unnamedAsk } from '../../core/domain/permission-text'
import { mod, sessionState } from './mod-state'

type DialogCalls = Pick<Mod, 'conversation' | 'publishStatus' | 'sendUi'> & {
  atoms: Pick<Mod['atoms'], 'dialogs'>
}

export async function openDialog(m: DialogCalls, dialog: Dialog) {
  await m.atoms.dialogs.update(d => [...d.filter(x => x.key !== dialog.key), dialog])
  void m.publishStatus()
  void m.sendUi(['read']).catch(() => undefined)
}

export async function closeDialogs(m: DialogCalls, key: string | null) {
  const closing = (await m.atoms.dialogs.read()).filter(d => key === null || d.key === key)
  if (closing.length === 0) return
  sessionState.isPermissionAnswered = true
  await m.atoms.dialogs.update(d => (key === null ? [] : d.filter(x => x.key !== key)))
  void m.publishStatus()
  void m.sendUi(['read']).catch(() => undefined)
}

export async function clearingDialog<T>(m: DialogCalls, key: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } finally {
    await closeDialogs(m, key)
  }
}

/** The row for a permission dialog that no call the inbox saw accounts for. session.state names no call. */
const UNNAMED_ASK: Dialog = {
  kind: 'permission',
  ...unnamedAsk(CLAUDE_CODE.agent),
  key: 'session.state permission prompt',
}

/**
 * tool.check: notes the call and whether its verdict is an ask. Its row shows only while session.state reports a
 * permission dialog, since auto mode's classifier settles some asks with no dialog. A query asks no PreToolUse hook, so
 * a call the query allows stays noted until it runs or ends, in case a PreToolUse hook asks.
 */
export async function noteCheck(m: DialogCalls, id: string, tool: string, rawInput: unknown) {
  const input = (rawInput ?? {}) as Record<string, unknown>
  askedCalls.set(id, null)
  try {
    const { decision } = await m.conversation.checkTool(tool, input)
    const row: Dialog = { kind: 'permission', ...claudeAsk(CLAUDE_CODE.agent, tool, input), key: callKey(tool, input) }
    if (askedCalls.has(id)) askedCalls.set(id, { row, isAsk: decision === 'ask' })
  } catch {
    askedCalls.delete(id)
  }
  await showAskedRow(m)
}

/** session.state: Claude Code opened a permission dialog, or no longer waits on one. */
export async function sessionStateChanged(m: DialogCalls, state: { status: string; waitingFor?: string }) {
  sessionState.isAskingPermission = state.status === 'waiting' && state.waitingFor === 'permission prompt'
  if (sessionState.isAskingPermission) {
    sessionState.isPermissionAnswered = false
    return showAskedRow(m)
  }
  for (const row of (await m.atoms.dialogs.read()).filter(d => d.kind === 'permission')) await closeDialogs(m, row.key)
}

/**
 * While a permission dialog is open and no permission row shows, shows the row of the oldest call whose verdict was an
 * ask. session.state names no call, so the row takes the oldest. Another dialog can open as one closes, with no
 * session.state between them, so each call that leaves the list shows the next.
 *
 * With no such call, the dialog may come from a PreToolUse hook, which the verdict query does not ask. Once every
 * verdict is read, the row names the oldest noted call that has not run, else no call. It shows only until a
 * dialog row closes in that dialog, and not beside a question row.
 */
export async function showAskedRow(m: DialogCalls) {
  if (!mod.isOn || !sessionState.isAskingPermission) return
  const open = await m.atoms.dialogs.read()
  if (open.some(d => d.kind === 'permission')) return
  const calls = [...askedCalls.values()]
  const oldestAsk = calls.find(call => call?.isAsk)
  const isVerdictPending = calls.includes(null)
  const isQuestionOpen = open.length > 0
  const mayGuessRow = !isVerdictPending && !isQuestionOpen && !sessionState.isPermissionAnswered
  if (oldestAsk) await openDialog(m, oldestAsk.row)
  else if (mayGuessRow) await openDialog(m, calls.find(call => call !== null)?.row ?? UNNAMED_ASK)
}

/**
 * tool.run: the call was allowed, by the person or by auto mode, so its permission step is over. Ends the wait for its
 * permission row and closes the row. An AskUserQuestion call's dialog is its run, which its tool.call hook closes.
 */
export async function callAllowed(
  m: DialogCalls,
  id: string | undefined,
  tool: string,
  input: Record<string, unknown>,
) {
  if (tool === 'AskUserQuestion') return
  if (id) askedCalls.delete(id)
  await closeDialogs(m, callKey(tool, input))
  await showAskedRow(m)
}
