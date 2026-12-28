import { claudeToolAction } from '../../core/domain/claude-tool-words'
import {
  describedAction,
  permissionAsk,
  serverToolAction,
  type PermissionAsk,
  type ToolAction,
} from '../../core/domain/permission-text'
import { ANTIGRAVITY } from './texts'

function actionOf(asked: string): ToolAction {
  const [, server, serverTool] = /^McpTool:\s*([^/]+)\/(.+)$/.exec(asked) ?? []
  if (server && serverTool) return serverToolAction(server, serverTool)
  const [, tool, detail] = /^(\w+)(?::\s*(.+))?$/.exec(asked) ?? []
  if (tool === undefined) return { does: describedAction(asked) || 'use a tool' }
  if (detail === undefined || tool === 'Bash') return claudeToolAction(tool, { command: detail })

  return { does: `${claudeToolAction(tool, {}).does}: ${detail}` }
}

/**
 * What agy's permission prompt asks, from the message agy gives the terminal: "Approve " and the tool, as "Bash" or
 * "McpTool: linear_linear/create_issue", or a question of its own, as "Trust this folder?".
 */
export const agyAsk = (message: string): PermissionAsk =>
  permissionAsk(
    ANTIGRAVITY.agent,
    actionOf(
      message
        .trim()
        .replace(/^Approve\s+/i, '')
        .replace(/\?+$/, '')
        .trim(),
    ),
  )
