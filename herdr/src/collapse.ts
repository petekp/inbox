import { HERDR_FORMAT } from '../../core/remote/herdr'
import type { CollapseFile } from '../../core/remote/herdr-press-file'
import type { ReadSession } from '../../core/remote/herdr-read'
import { newPressId, pressPath } from './press-file'
import type { QueueIo } from './queue-io'
import { ReadGate } from './reads'
import type { HomeKey } from './session-homes'

type Save = {
  io: QueueIo
  homeKey: HomeKey
  to: { appHome: string; sessionId: string }
  read: Extract<ReadSession, { is: 'read' }>
  row: string
  collapse: { isCollapsed: boolean; at: number }
}

type Pending = {
  io: QueueIo
  path: string
  terminal: string
  file: CollapseFile
  mayExist: boolean
}

type Starting = { startTask(body: () => Promise<void>, refused: () => void): void }

/** Keep the last requested fold per row and home. Writes for a row must land in order. */
export class CollapseSaves {
  private unsaved = new Map<string, Pending>()
  private writes = new ReadGate()

  save({ io, homeKey, to, read, row, collapse }: Save, cx: Starting): void {
    if (!read.savesCollapses) return
    const id = newPressId(collapse.at, io.random())
    const file: CollapseFile = { format: HERDR_FORMAT, id, collapse: { row, ...collapse } }
    const path = pressPath(to.appHome, to.sessionId, id)
    this.unsaved.set(JSON.stringify([homeKey, row]), {
      io,
      path,
      terminal: read.envelope.terminal,
      file,
      mayExist: false,
    })
    this.retry(cx)
  }

  retry(cx: Starting): void {
    for (const [key, pending] of this.unsaved) {
      const lease = this.writes.ask(key, false, pending.io.now())
      if (!lease) continue
      const write = async () => {
        try {
          while (this.writes.holds(lease)) {
            const current = this.unsaved.get(key)
            if (!current) return
            this.writes.renew(lease, current.io.now())
            const finished = await writeCollapse(current).catch(() => false)
            if (!this.writes.holds(lease)) return
            if (this.unsaved.get(key) !== current) continue
            if (finished) this.unsaved.delete(key)
            return
          }
        } finally {
          this.writes.release(lease)
        }
      }
      cx.startTask(write, () => this.writes.release(lease))
      if (!this.writes.holds(lease)) return
    }
  }
}

async function writeCollapse(pending: Pending): Promise<boolean> {
  const { io, path, file, terminal } = pending
  if (pending.mayExist) {
    const gone = await io.isGone(path)
    if (gone === null) return false
    // A missing file may already have been consumed. Replaying it can undo a newer fold from another pane.
    if (!gone) await io.wake(terminal, file.id)
    return true
  }
  pending.mayExist = true
  const failure = await io.write(path, JSON.stringify(file))
  if (failure !== null) {
    pending.mayExist = typeof failure !== 'string'
    return false
  }
  await io.wake(terminal, file.id)
  return true
}
