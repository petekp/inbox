import type { SessionKey } from '../../core/domain/session-tree'
import type { PageBlockedAgent } from '../../core/view/coordinator-page'
import type { RowBlock } from './blocks'
import { button, GO_THERE } from './blocks'
import { controlLines } from './control-lines'
import { FROM_NOWHERE } from '../../core/view/scoped-from'
import { fromLines } from './draw-scoped-buttons'
import type { PageRows } from './draw-scoped-rows'

/**
 * An agent that waits in its own terminal, among the rows of session `holderKey`, which is null where nothing above the
 * row names a session. `under` is the line under its title, and `openLead` what that line says first once the row is
 * open. The line ends with the session that started the agent when that is not the holder. The row opens to why the
 * agent waits and the way there.
 */
export function blockedAgentBlock(
  agent: PageBlockedAgent,
  holderKey: SessionKey | null,
  under: string | null,
  o: PageRows,
  openLead?: string,
): RowBlock {
  const { id, startedBy } = agent
  const sessionKey = agent.opens ?? holderKey
  const isSelected = id === o.ui.selectedKey
  const isCollapsed = o.ui.collapsedRows.has(id)
  const isOpen = isSelected && !isCollapsed
  const terminal = agent.terminal ?? (sessionKey === null ? null : o.lookup(sessionKey)?.terminal)
  const buttonId = `${id} session`
  if (isOpen && terminal && sessionKey !== null)
    o.actions.set(buttonId, {
      id: buttonId,
      sessionKey,
      label: GO_THERE,
      preconditions: [],
      focusTerminal: terminal,
    })
  const controls = controlLines(
    isOpen && terminal ? [button(buttonId, GO_THERE, 'normal', { is: 'focusTerminal' })] : [],
    { id, kind: 'plain', isTyping: false, isShown: () => false, reasons: [], canPutOff: isOpen },
  )
  const isStartedElsewhere = startedBy !== null && startedBy.sessionKey !== holderKey
  const from = isStartedElsewhere ? startedBy.from : FROM_NOWHERE

  return {
    kind: 'row',
    id,
    depth: 0,
    tree: [],
    mark: agent.mark,
    title: agent.title,
    age: null,
    ...(under === null ? {} : { source: under, isPlainSource: true as const, ...(isOpen ? { from } : {}) }),
    ...(agent.opens === null ? {} : { opens: agent.opens }),
    feedback: null,
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...(isCollapsed ? { isCollapsed: true as const } : {}),
    body: [
      ...(isOpen && under === null ? fromLines(from, openLead) : []),
      ...(isOpen && agent.summary ? [{ part: 'context' as const, text: agent.summary, tone: 'muted' as const }] : []),
      ...controls.body,
    ],
    buttons: controls.buttons,
    field: null,
  }
}
