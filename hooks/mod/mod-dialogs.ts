import type { Dialog } from '../../types'
import type { Mod } from './mod-ports'
import { askedCalls, callKey } from './mod-records'
import { permissionText } from '../../core/domain/permission-text'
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
  if (!(await m.atoms.dialogs.read()).some(d => key === null || d.key === key)) return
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

/**
 * tool.check: notes a call whose verdict is an ask. Its row shows only while session.state reports a permission
 * dialog, since auto mode's classifier settles some asks with no dialog. A query asks no PreToolUse hook, so an ask
 * that only a PreToolUse hook makes shows no row.
 */
export async function noteCheck(m: DialogCalls, id: string, tool: string, rawInput: unknown) {
  const input = (rawInput ?? {}) as Record<string, unknown>
  askedCalls.set(id, null)
  try {
    const { decision } = await m.conversation.checkTool(tool, input)
    if (decision === 'ask' && askedCalls.has(id))
      askedCalls.set(id, { kind: 'permission', text: permissionText(tool, input), key: callKey(tool, input) })
    else askedCalls.delete(id)
  } catch {
    askedCalls.delete(id)
  }
  await showAskedRow(m)
}

/** session.state: Claude Code opened a permission dialog, or no longer waits on one. */
export async function sessionStateChanged(m: DialogCalls, state: { status: string; waitingFor?: string }) {
  sessionState.isAskingPermission = state.status === 'waiting' && state.waitingFor === 'permission prompt'
  if (sessionState.isAskingPermission) return showAskedRow(m)
  for (const row of (await m.atoms.dialogs.read()).filter(d => d.kind === 'permission')) await closeDialogs(m, row.key)
}

/**
 * While a permission dialog is open and no permission row shows, shows the row of the oldest call whose verdict was an
 * ask. session.state names no call, so the row takes the oldest. Another dialog can open as one closes, with no
 * session.state between them, so each call that leaves the list shows the next.
 */
export async function showAskedRow(m: DialogCalls) {
  if (!mod.isOn || !sessionState.isAskingPermission) return
  if ((await m.atoms.dialogs.read()).some(d => d.kind === 'permission')) return
  const oldest = [...askedCalls.values()].find(dialog => dialog !== null)
  if (oldest) await openDialog(m, oldest)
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
