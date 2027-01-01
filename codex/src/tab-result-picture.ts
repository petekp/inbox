import { RESULT_PICTURE_TOOL } from '../../core/view/mcp-tab'
import type { ResultPictureReply } from '../../core/view/mcp-tab'
import { callTool, READ_TIMEOUT_MS } from './tab-host'
import { tabState } from './tab-state'

/** The last picture the server sent, by when the agent gave the result it shows. */
let held: ResultPictureReply | null = null
let isAsking = false

async function ask() {
  isAsking = true
  try {
    held = await callTool<ResultPictureReply>(RESULT_PICTURE_TOOL.name, {}, READ_TIMEOUT_MS)
    if (!tabState.isDisposed) tabState.draw()
  } catch {
    // The next draw asks again.
  } finally {
    isAsking = false
  }
}

/**
 * The picture of the result given at `givenAt`: undefined until the server sends it, which this asks for, and null when
 * its file can't be drawn.
 */
export function resultPictureSrc(givenAt: number): string | null | undefined {
  if (held?.givenAt === givenAt) return held.src
  if (!isAsking) void ask()

  return undefined
}
