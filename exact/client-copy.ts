/// <reference path="./clipboard.d.ts" />
import { writeText } from '@exact/clipboard'
import type { NativeModule } from './app.contract.d.ts'

type Page = NativeModule | null | undefined
type Step = { step: 'start' | 'give' | 'finish'; sequence: number; text?: string | null }

/** Asks `modules/web/index.js`, which reaches the browser's clipboard. The iPhone app has none and may copy at any time. */
async function askPage(page: Page, step: Step): Promise<boolean> {
  const isBrowser = 'ClipboardItem' in globalThis
  if (!isBrowser || !page?.available) return false
  const answer: unknown = await page.later(step).catch(() => null)
  return typeof answer === 'object' && answer !== null && 'isCopied' in answer && answer.isCopied === true
}

/** Starts the copy of a press whose text the helper has yet to send. Call it before anything the press awaits. */
export const startCopy = (page: Page, sequence: number): void => void askPage(page, { step: 'start', sequence })

/** Gives the copy that `startCopy` began for `sequence` its text, or null when the press copies nothing. */
export const giveCopyText = (page: Page, sequence: number, text: string | null): void =>
  void askPage(page, { step: 'give', sequence, text })

/** Waits for the copy the press began, or copies `text` now when the browser did not take that one. */
export async function finishCopy(page: Page, sequence: number, text: string): Promise<void> {
  if (await askPage(page, { step: 'finish', sequence })) return
  await writeText(text)
}
