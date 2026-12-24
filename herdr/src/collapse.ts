import type { SessionKey } from '../../core/domain/session-tree'
import { HERDR_FORMAT } from '../../core/remote/herdr'
import type { CollapseFile } from '../../core/remote/herdr-press-file'
import type { ReadSession } from '../../core/remote/herdr-read'
import { newPressId, pressPath } from './press-file'
import type { QueueIo } from './press-queue'

type Collapse = { isCollapsed: boolean; at: number }

type Save = {
  io: Pick<QueueIo, 'random' | 'write' | 'wake'>
  sessionKey: SessionKey
  to: { appHome: string; sessionId: string }
  read: Extract<ReadSession, { is: 'read' }>
  row: string
  collapse: Collapse
}

/** As `PaneContext` says. */
type Starting = { startTask(body: () => Promise<void>, refused: () => void): void }

/**
 * The look's fold saves. A save Herdr refuses to start, or whose write it refuses, waits here, the latest for each
 * row, and `retry` starts it again.
 */
export class CollapseSaves {
  private unsaved = new Map<string, Save>()
  private saving = new Set<Save>()

  save(s: Save, cx: Starting): void {
    this.unsaved.set(`${s.sessionKey} ${s.row}`, s)
    this.retry(cx)
  }

  retry(cx: Starting): void {
    for (const [key, s] of this.unsaved) {
      if (this.saving.has(s)) continue
      this.saving.add(s)
      const write = async () => {
        const isWritten = await writeCollapse(s.io, s.to, s.read, s.row, s.collapse).then(
          () => true,
          () => false,
        )
        if (isWritten && this.unsaved.get(key) === s) this.unsaved.delete(key)
        this.saving.delete(s)
      }
      cx.startTask(write, () => void this.saving.delete(s))
      const isRefused = !this.saving.has(s)
      if (isRefused) return
    }
  }
}

/**
 * Writes a collapse file to the session's press folder, then wakes the host on the session's terminal. Writes nothing
 * when the host does not save collapses.
 */
export async function writeCollapse(
  io: Pick<QueueIo, 'random' | 'write' | 'wake'>,
  to: { appHome: string; sessionId: string },
  read: Extract<ReadSession, { is: 'read' }>,
  row: string,
  c: Collapse,
): Promise<void> {
  if (!read.savesCollapses) return
  const id = newPressId(c.at, io.random())
  const file: CollapseFile = { format: HERDR_FORMAT, id, collapse: { row, ...c } }
  if ((await io.write(pressPath(to.appHome, to.sessionId, id), JSON.stringify(file))) === null)
    await io.wake(read.envelope.terminal, id)
}
