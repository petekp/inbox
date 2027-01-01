import { RESULT_PICTURE_TOOL } from '../../core/view/mcp-tab'
import type { ResultPictureReply } from '../../core/view/mcp-tab'
import { callTool, READ_TIMEOUT_MS } from './tab-host'
import { tabState } from './tab-state'

/** The last picture the server sent, by when the agent gave the result it shows. */
let held: ResultPictureReply | null = null
let isAsking = false
/** The result the last reply was asked for. A reply for a newer one waits for the page that shows it. */
let answeredFor: number | null = null

async function ask(givenAt: number) {
  isAsking = true
  try {
    held = await callTool<ResultPictureReply>(RESULT_PICTURE_TOOL.name, {}, READ_TIMEOUT_MS)
    answeredFor = held.givenAt === givenAt ? null : givenAt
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
  if (held?.givenAt === givenAt) {
    answeredFor = null
    return held.src
  }
  if (!isAsking && answeredFor !== givenAt) void ask(givenAt)

  return undefined
}
