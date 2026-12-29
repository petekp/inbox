// A `git push` that printed no "To <repository>" line, as with `-q`, `2>/dev/null` or `| tail -1`.

import { remotePathsIn, type Run } from './gh'
import { pushedPaths } from './session-repos'

/** A text a command reads from the lines below it, as in `cat <<EOF`, with what follows its first line's mark. */
const HERE_TEXT = /(?<!<)<<-?[^\S\n]*(['"]?)(\w+)\1([^\n]*)\n(?:[^]*?\n)??[^\S\n]*\2(?=\n|$)/g

/** The parts of a shell line: a quoted text, a redirect, what ends a command, and a bare word. */
const PARTS =
  /\\\n|'[^']*'|"(?:[^"\\]|\\[^])*"|\\[^]|\d*[<>]+(?:&\d)?|&>+|&&|\|\||[;|&\n()]|[^\S\n]+|[^\s'"\\;|&()<>]+/g
const REDIRECT = /^(?:\d*[<>]|&>)/
const COMMAND_END = /^(?:&&|\|\||[;|&\n()])$/

/** A word that can stand before a command's name: a variable it sets, a shell keyword, or a program that runs it. */
const BEFORE_NAME = /^(?:\w+=.*|if|then|elif|else|while|until|do|time|command|env|sudo|[!{])$/s

/** Git's own words for a push that failed. */
const FAILED = /^(?:fatal|error):/m

/** The folders the `-C` options of a `git push` name, given git's arguments. Null for another git command. */
function pushOptionFolders(args: string[]): string[] | null {
  const folders: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '-C') folders.push(args[++i] ?? '')
    else if (arg === '-c') i++
    else if (!arg.startsWith('-')) {
      const isTrial = args.includes('--dry-run', i) || args.includes('-n', i)
      return arg === 'push' && !isTrial ? folders : null
    }
  }

  return null
}

/**
 * For each `git push` a shell line runs, the folders to go through to where it runs: each `cd` before it, then each of
 * its `-C` options. A `cd` in parentheses ends with them. A folder the shell works out, such as `$DIR`, stays as
 * written, so git finds no repository there.
 */
export function pushFolders(command: string): string[][] {
  const pushes: string[][] = []
  const outer: string[][] = []
  let folders: string[] = []
  let words: string[] = []
  let word = ''
  let isInComment = false
  const endWord = () => {
    if (word !== '') words.push(word)
    word = ''
  }
  const endCommand = () => {
    endWord()
    const [name, ...args] = words.slice(words.findIndex(w => !BEFORE_NAME.test(w)))
    const pushed = name === 'git' ? pushOptionFolders(args) : null
    if (pushed) pushes.push([...folders, ...pushed])
    if (name === 'cd') folders = [...folders, args.find(arg => arg === '-' || !arg.startsWith('-')) ?? '~']
    words = []
  }
  for (const [part] of command.replace(HERE_TEXT, '$3').matchAll(PARTS)) {
    if (part === '\n') isInComment = false
    if (isInComment) continue
    const isComment = word === '' && part.startsWith('#')
    if (isComment) isInComment = true
    else if (COMMAND_END.test(part)) {
      endCommand()
      if (part === '(') outer.push(folders)
      if (part === ')') folders = outer.pop() ?? folders
    } else if (REDIRECT.test(part) || /^(?:\s|\\\n)/.test(part)) endWord()
    else word += /^['"]/.test(part) ? part.slice(1, -1) : part.replace(/^\\/, '')
  }
  endCommand()

  return pushes
}

/**
 * The paths of the repositories a finished command, run in `folder`, pushed to without printing them: each repository
 * a remote of the pushing folder names. None when the output names as many repositories as the command pushed from
 * folders, since `pushedPaths` reads those, or when git said a push failed.
 */
export async function quietPushPaths(run: Run, command: string, output: string, folder: string): Promise<string[]> {
  const pushes = new Map(pushFolders(command).map(through => [through.join('\n'), through]))
  if (pushes.size <= pushedPaths(command, output).length || FAILED.test(output)) return []
  const read = await Promise.all([...pushes.values()].map(through => remotePathsIn(run, folder, through)))

  return read.flat()
}
