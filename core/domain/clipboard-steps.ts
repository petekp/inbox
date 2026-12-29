// The commands that only put a file or a text on the clipboard. Their button copies that text, not the command.

import type { Help } from '../../types'
import { baseName } from './open-targets'
import { clipLabel } from './text'

/** A step that copies the text of the file at `path`, which is read at the press. */
export type FileCopy = { kind: 'copy-file'; path: string; name: string }

const CLIPBOARD = /(?:pbcopy|wl-copy|xclip +-sel(?:ection)? +clip(?:board)?)/.source

/** One word a shell reads as written: in single quotes, in double quotes with nothing to expand, or bare. */
const WORD = /('[^']+'|"[^"$\x60\\!]+"|(?:[^\s'"$\x60\\|&;<>()*?[\]{}!#]|\\[^\n])+)/.source

const FILE_FORMS = [new RegExp(`^${CLIPBOARD} *< *${WORD}$`), new RegExp(`^cat +${WORD} *\\| *${CLIPBOARD}$`)]

/** The forms that take their word as it is, with no escape or format read in it. */
const TEXT_FORMS = [
  new RegExp(`^${CLIPBOARD} *<<< *${WORD}$`),
  new RegExp(`^printf +(?:%s|'%s'|"%s") +${WORD} *\\| *${CLIPBOARD}$`),
]
const ECHO_FORM = new RegExp(`^(?:echo(?: +-n)?|printf) +${WORD} *\\| *${CLIPBOARD}$`)

/** A word echo or printf reads as an option, an escape or a format. */
const READ_OTHERWISE = /^-|[\\%]/

const LABEL_CHARS = 40

/** The word of `command` as it is written there, by the first of `forms` that fits, or null when none does. */
const wordIn = (command: string, forms: readonly RegExp[]): string | null =>
  forms.map(form => form.exec(command)?.[1]).find(word => word !== undefined) ?? null

/** Whether the shell expands nothing in `word`: a bare "~" can be a home folder, and zsh reads "=name" as a program. */
const isReadAsWritten = (word: string) => /^['"]/.test(word) || !/~|^=/.test(word)

const unquoted = (word: string) => (/^['"]/.test(word) ? word.slice(1, -1) : word.replace(/\\(.)/g, '$1'))

function fileCopy(word: string): FileCopy | null {
  const path = unquoted(word)
  const isOption = path.startsWith('-')
  const isQuotedTilde = path.startsWith('~') && !word.startsWith('~/')
  const isExact = isReadAsWritten(word.replace(/^~\//, ''))

  return isOption || isQuotedTilde || !isExact
    ? null
    : { kind: 'copy-file', path, name: `the text in ${baseName(path)}` }
}

/**
 * What a command step for this computer puts on the clipboard, when that is all it does: the text of a file, as in
 * "pbcopy < reply.md" and "cat reply.md | pbcopy", or a text, as in "echo 'Approved' | pbcopy". Null for any other step.
 */
export function clipboardStep(help: Help): FileCopy | Extract<Help, { kind: 'copy' }> | null {
  const isCommandHere = help.kind === 'run' || (help.kind === 'terminal' && help.computer === undefined)
  if (!isCommandHere) return null
  const command = help.command.trim()
  const file = wordIn(command, FILE_FORMS)
  if (file !== null) return fileCopy(file)
  const echoed = wordIn(command, [ECHO_FORM])
  const isEchoedAsWritten = echoed !== null && !READ_OTHERWISE.test(unquoted(echoed))
  const word = wordIn(command, TEXT_FORMS) ?? (isEchoedAsWritten ? echoed : null)
  if (word === null || !isReadAsWritten(word)) return null
  const text = unquoted(word)
  const shown = clipLabel(text.trim().replace(/\s+/g, ' '), LABEL_CHARS)

  return { kind: 'copy', text, name: `the text “${shown}”` }
}
