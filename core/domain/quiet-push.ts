// A `git push` that printed no "To <repository>" line, as with `-q`, `2>/dev/null` or `| tail -1`.

import { remotePathsIn, type Run } from './gh'
import { pushedPaths } from './session-repos'

/** The parts of a shell line: a quoted text, a redirect to another output, what ends a command, and a bare word. */
const PARTS = /\\\n|'[^']*'|"(?:[^"\\]|\\[^])*"|\\[^]|\d*>&\d|&>|&&|\|\||[;|&\n()]|[^\S\n]+|[^\s'"\\;|&()]+/g
const COMMAND_END = /^(?:&&|\|\||[;|&\n()])$/
const ASSIGNMENT = /^\w+=/

/** The folders the `-C` options of a `git push` name, given git's arguments. Null for another git command. */
function pushOptionFolders(args: string[]): string[] | null {
  const folders: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '-C') folders.push(args[++i] ?? '')
    else if (arg === '-c') i++
    else if (!arg.startsWith('-')) return arg === 'push' ? folders : null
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
  const endWord = () => {
    if (word !== '') words.push(word)
    word = ''
  }
  const endCommand = () => {
    endWord()
    const [name, ...args] = words.slice(words.findIndex(w => !ASSIGNMENT.test(w)))
    const pushed = name === 'git' ? pushOptionFolders(args) : null
    if (pushed) pushes.push([...folders, ...pushed])
    if (name === 'cd') folders = [...folders, args[0] ?? '~']
    words = []
  }
  for (const [part] of command.matchAll(PARTS)) {
    if (COMMAND_END.test(part)) {
      endCommand()
      if (part === '(') outer.push(folders)
      if (part === ')') folders = outer.pop() ?? folders
    } else if (/^(?:\s|\\\n)/.test(part)) endWord()
    else word += /^['"]/.test(part) ? part.slice(1, -1) : part.replace(/^\\/, '')
  }
  endCommand()

  return pushes
}

/**
 * The paths of the repositories a finished command, run in `folder`, pushed to without printing them: each repository
 * a remote of the pushing folder names. None when the output names one, since `pushedPaths` reads it.
 */
export async function quietPushPaths(run: Run, command: string, output: string, folder: string): Promise<string[]> {
  if (pushedPaths(command, output).length > 0) return []
  const read = await Promise.all(pushFolders(command).map(through => remotePathsIn(run, folder, through)))

  return read.flat()
}
