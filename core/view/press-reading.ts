import type { ClientId } from '../domain/client-features'
import { sessionDisplayName } from '../domain/session-tree'
import type { SessionKey } from '../domain/session-tree'
import { drawableText } from '../domain/text'
import { bannerOf } from './banners'
import type { BannerView } from './banners'
import type { ScopedStatusNode } from './scoped-view'

/** Why a look sends no press to a session whose host stopped reading its press folder. */
export const notTakingPressesReason = (agent: string): string =>
  `${drawableText(agent)} isn't picking up what you press here.`

/**
 * The command that starts the host again on the conversation `sessionId`, which starts its press reading again. Null
 * for omp, which restarts from inside the session, and for a host this build does not know.
 */
export function resumeCommand(host: ClientId | string, sessionId: string): string | null {
  switch (host) {
    case 'claude-code':
      return `claude --resume ${sessionId}`
    case 'codex':
      return `codex resume ${sessionId}`
    case 'antigravity':
      return `agy --resume ${sessionId}`
    default:
      return null
  }
}

/** How the person makes the host read presses again, in the host's own words. */
function fixStep(agent: string, host: ClientId | string, sessionId: string): string {
  const command = resumeCommand(host, sessionId)
  if (command) return `Quit ${drawableText(agent)} in the session, then run ${command} to fix it.`

  return host === 'omp' ? 'Type /restart in the session to fix it.' : 'Restart the session to fix it.'
}

/** The banner of a session whose host stopped reading its press folder, with how to fix it. */
export function notTakingPressesBanner(agent: string, host: ClientId | string, sessionId: string): BannerView {
  return bannerOf('not-taking-presses', `${notTakingPressesReason(agent)} ${fixStep(agent, host, sessionId)}`)
}

/**
 * The banner All and a coordinator's page draw while sessions they show are not reading presses, naming each one. An ended
 * or unreachable session is left out, since its last read no longer says what its host does.
 */
export function scopedNotTakingPressesBanners(
  nodes: readonly ScopedStatusNode[],
  isNotTakingPresses: (key: SessionKey) => boolean,
): (BannerView & { sessionKeys: readonly SessionKey[] })[] {
  const everyNode = (n: ScopedStatusNode): ScopedStatusNode[] => [n, ...n.children.flatMap(everyNode)]
  const named = nodes.flatMap(everyNode).filter(node => {
    const isAnswering = node.state !== 'ended' && node.state !== 'unreachable'
    return isAnswering && isNotTakingPresses(node.sessionKey)
  })
  if (named.length === 0) return []
  const names = named.map(node => sessionDisplayName(node.sessionName))
  const isOne = names.length === 1
  const listed = isOne ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  const lead = `${drawableText(listed)} ${isOne ? "isn't" : "aren't"} picking up what you press here.`

  return [
    {
      ...bannerOf('not-taking-presses', lead),
      lead,
      body: `Go to ${isOne ? 'it' : 'each one'} to see how to fix it.`,
      sessionKeys: named.map(node => node.sessionKey),
    },
  ]
}
