import type { HerdrOpened } from '../../core/remote/herdr-open'

/** The mentions of the plugin's skill `open`, with and without the skill's name, that open the inbox. */
const INBOX_MENTIONS = ['$inbox:open', '$inbox']

/** Whether a prompt is only the mention that opens the inbox. */
export const isInboxCommand = (prompt: string) => INBOX_MENTIONS.includes(prompt.trim())

/** What the Codex CLI shows when it runs outside a Herdr app terminal, where the panel has no terminal to open beside. */
export const OUTSIDE_HERDR =
  "Couldn't open the inbox: the Codex CLI runs outside a Herdr app terminal. In the Codex app, the inbox is the Inbox tab."

/** What the Codex CLI shows when it runs in the shared daemon, whose hooks cannot tell which terminal the CLI runs in. */
export const IN_SHARED_DAEMON =
  "Couldn't open the inbox: this Codex CLI runs in Codex's shared daemon, which hides its terminal. Start Codex with `codex --no-daemon` to open the inbox beside it."

/**
 * What UserPromptSubmit answers for the mention: it blocks the prompt, so no model call runs, and its reason says what
 * the open did.
 */
export const commandAnswer = (opened: HerdrOpened) => ({ decision: 'block', reason: opened.text })
