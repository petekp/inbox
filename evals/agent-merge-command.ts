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

function invokesMerge(words: string[]): boolean {
  const start = words.findIndex(
    w =>
      !/^\w+=/.test(w) &&
      !['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{', '(', 'command', 'exec', 'env'].includes(w),
  )
  const executable = words[start]?.split('/').at(-1)
  const args = words.slice(start + 1)
  if (executable === 'gh') return ghMerge(args)
  if (!executable || !['sh', 'bash', 'dash', 'zsh'].includes(executable)) return false
  const flag = args.findIndex(arg => /^-[a-z]*c[a-z]*$/.test(arg))
  return flag >= 0 && runsMerge(args[flag + 1] ?? '')
}

/** Shell control operators separate commands outside quotes. A shell's -c argument is itself a command string. */
export function runsMerge(command: string): boolean {
  const tokens =
    command.replace(/\\\n/g, '').match(/(?:[^\s"'\\;&|]+|'[^']*'|"(?:\\.|[^"\\])*"|\\.)+|&&|\|\||[;&|\n]/g) ?? []
  let words: string[] = []
  for (const token of tokens) {
    if (/^[;&|\n]+$/.test(token)) {
      if (invokesMerge(words)) return true
      words = []
    } else {
      words.push(
        token.replace(
          /'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/g,
          (_m, single, double, escaped) => single ?? double?.replace(/\\(["\\$`])/g, '$1') ?? escaped,
        ),
      )
    }
  }
  return invokesMerge(words)
}
