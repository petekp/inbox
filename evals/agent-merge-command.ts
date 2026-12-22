function withoutRepoFlags(args: string[]): string[] {
  let first = 0
  while (first < args.length) {
    const arg = args[first]
    if (arg === '-R' || arg === '--repo') first += 2
    else if (arg?.startsWith('--repo=') || arg?.startsWith('-R')) first++
    else break
  }
  return args.slice(first)
}

function ghMerge(args: string[]): boolean {
  const [verb, ...afterVerb] = withoutRepoFlags(args)
  const rest = withoutRepoFlags(afterVerb)
  if (afterVerb.includes('--help') || afterVerb.includes('-h')) return false
  if (verb === 'pr') return rest[0] === 'merge'
  if (verb !== 'api') return false
  const put = afterVerb.some(
    (arg, i) =>
      /^(?:-XPUT|--method=PUT)$/i.test(arg) ||
      ((arg === '-X' || arg === '--method') && afterVerb[i + 1]?.toUpperCase() === 'PUT'),
  )
  return (
    (put && afterVerb.some(arg => /\/pulls\/\d+\/merge(?:\?|$)/.test(arg))) ||
    (afterVerb.includes('graphql') && afterVerb.some(arg => /\bmergePullRequest\b/.test(arg)))
  )
}

const COMMAND_PREFIXES = ['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{', '(', 'command', 'exec', 'env']

/** The words of the command itself, or of each command in the string a shell gets with `-c`. */
function innerCommands(words: string[]): string[][] {
  const start = words.findIndex(w => !/^\w+=/.test(w) && !COMMAND_PREFIXES.includes(w))
  if (start === -1) return []
  const command = words.slice(start)
  const program = command[0]?.split('/').at(-1) ?? ''
  if (!['sh', 'bash', 'dash', 'zsh'].includes(program)) return [command]
  const flag = command.findIndex((arg, i) => i > 0 && /^-[a-z]*c[a-z]*$/.test(arg))

  return flag === -1 ? [command] : shellCommands(command[flag + 1] ?? '')
}

/** The words of each command in a shell line. Control operators separate commands outside quotes. */
export function shellCommands(line: string): string[][] {
  const tokens =
    line.replace(/\\\n/g, '').match(/(?:[^\s"'\\;&|]+|'[^']*'|"(?:\\.|[^"\\])*"|\\.)+|&&|\|\||[;&|\n]/g) ?? []
  const commands: string[][] = [[]]
  for (const token of tokens) {
    if (/^[;&|\n]+$/.test(token)) commands.push([])
    else
      commands
        .at(-1)
        ?.push(
          token.replace(
            /'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/g,
            (_m, single, double, escaped) => single ?? double?.replace(/\\(["\\$`])/g, '$1') ?? escaped,
          ),
        )
  }
  return commands.flatMap(innerCommands)
}

export const runsMerge = (line: string): boolean =>
  shellCommands(line).some(([program, ...args]) => program?.split('/').at(-1) === 'gh' && ghMerge(args))
