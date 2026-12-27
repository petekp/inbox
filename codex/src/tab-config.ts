import type { ClientId } from '../../core/domain/client-features'
import { MAX_MCP_REPLY_CHARS } from '../../core/view/mcp-tab'

type TabHostId = 'codex' | 'antigravity'

type TabConfig = {
  host: TabHostId
  client: ClientId
  agent: string
  connectError: string
  goneText: string
  /** Shown once the part of the server that never reloads is older than the installed build. */
  restartText?: string
  maxReplyChars?: number
}

const CONFIGS: Record<TabHostId, TabConfig> = {
  codex: {
    host: 'codex',
    client: 'codex',
    agent: 'Codex',
    connectError: 'The inbox could not connect to Codex.',
    goneText:
      'Quit and reopen Codex to load the installed inbox. Its files were moved or removed, so it still runs the version Codex started with.',
  },
  antigravity: {
    host: 'antigravity',
    client: 'antigravity',
    agent: 'Antigravity',
    connectError: 'The inbox could not connect to Antigravity.',
    goneText:
      'Quit and reopen Antigravity to load the installed inbox. Its files were moved or removed, so it still runs the version Antigravity started with.',
    restartText:
      'Quit and reopen Antigravity to finish updating the inbox. Until then, part of its server is from the version Antigravity started with.',
    maxReplyChars: MAX_MCP_REPLY_CHARS,
  },
}

const HOST: TabHostId = typeof TAB_HOST === 'string' && TAB_HOST === 'antigravity' ? 'antigravity' : 'codex'

export const TAB_CONFIG: TabConfig = CONFIGS[HOST]
