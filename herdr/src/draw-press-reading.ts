import type { SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import type { ScopedStatusNode } from '../../core/view/scoped-view'
import { notTakingPressesBanner, resumeCommand, scopedNotTakingPressesBanners } from '../../core/view/press-reading'
import { ROW_COPY } from '../../core/view/rows'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { LocalResult } from '../../types'
import type { Block, Does } from './blocks'
import { button } from './blocks'
import type { CachedSession } from './herdr-provider'
import { resultLine } from './out'
import type { HeldRead } from './reads'

type Read = Extract<ReadSession, { is: 'read' }>

/** The id of the banner a session gets while its host is not reading its presses. */
const BANNER_ID = 'presses'

/** A session whose host stopped reading its press folder, with how the look's Copy command ended, if it was pressed. */
export type PressReadingScreen = { agent: string; host: string; sessionId: string; copied: LocalResult | null }

/**
 * How each session's Copy command ended, by session id, which the look draws on the banner until a read says the host
 * takes presses again.
 */
export class CommandCopies {
  private readonly results = new Map<string, LocalResult>()

  /** How the Copy command of session `sessionId` ended, or null when it was not pressed since its banner showed. */
  of(sessionId: string): LocalResult | null {
    return this.results.get(sessionId) ?? null
  }

  /** Whether a Copy result still waits to show on its banner. */
  isHolding(): boolean {
    return this.results.size > 0
  }

  /** Forgets the Copy result of the session `read` shows when its host takes presses, so its next banner has none. */
  took(read: HeldRead | null): void {
    if (read?.is === 'read' && !read.isNotTakingPresses) this.results.delete(read.envelope.sessionId)
  }

  /** Puts the command on the clipboard of `cx`, and keeps how that went for the banner of session `does.id`. */
  copy(does: Extract<Does, { is: 'copy' }>, cx: { write_to_clipboard(text: string): void; notify(): void }): void {
    const part = { kind: 'copy' as const, name: does.name, isCommand: false }
    try {
      cx.write_to_clipboard(does.text)
      this.results.set(does.id, { state: 'done', parts: [{ ...part, error: null }], at: Date.now() })
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      this.results.set(does.id, { state: 'failed', parts: [{ ...part, error }], at: Date.now() })
    }
    cx.notify()
  }
}

export function pressReadingOf(read: Read, copies: Pick<CommandCopies, 'of'>): PressReadingScreen | null {
  if (!read.isNotTakingPresses) return null
  const { agent, host, sessionId } = read.envelope

  return { agent, host, sessionId, copied: copies.of(sessionId) }
}

/** The banner at the top of every tab while the session's host is not reading its presses, with how to fix it. */
export function pressReadingBlocks(s: PressReadingScreen | null): Block[] {
  if (!s) return []
  const command = resumeCommand(s.host, s.sessionId)
  const copy = command
    ? [
        button(`${BANNER_ID} copy`, 'Copy command', 'normal', {
          is: 'copy',
          id: s.sessionId,
          text: command,
          name: 'the command',
        }),
      ]
    : []
  const goToSession = button(`${BANNER_ID} session`, ROW_COPY.goToSession, 'quiet', { is: 'focusTerminal' })
  const copied = s.copied ? resultLine(s.copied, null) : null

  return [
    {
      kind: 'banner',
      id: BANNER_ID,
      banner: notTakingPressesBanner(s.agent, s.host, s.sessionId),
      areButtonsUnder: true,
      buttons: [...copy, goToSession],
      feedback: copied && { text: copied.text, tone: copied.tone },
    },
  ]
}

/** The banner Group and All draw while sessions they show are not reading presses, naming each one. */
export function notTakingPressesBanners(
  nodes: readonly ScopedStatusNode[],
  lookup: (key: SessionKey) => CachedSession | undefined,
): BannerView[] {
  return scopedNotTakingPressesBanners(nodes, key => {
    const entry = lookup(key)
    return entry !== undefined && isHeldNotTakingPresses(entry)
  })
}

/** Whether the session's last read says its host is not reading presses, which Group and All name in their banner. */
export function isHeldNotTakingPresses(entry: CachedSession): boolean {
  const read = entry.held.read
  return read?.is === 'read' && read.isNotTakingPresses
}
