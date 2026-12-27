const answer = (exitCode: number, stderr = '', stdout = '') => ({
  exitCode,
  stdout,
  stderr,
  isStdoutTruncated: false,
  isStderrTruncated: false,
})

export function fileCommand(argv: readonly string[], written: Record<string, string>, isMoveFailing: boolean) {
  if (argv[0] === 'chmod') {
    const operands = argv[1] === '--' ? argv.slice(3) : argv.slice(2)
    const missing = operands.find(path => !(path in written))
    return missing === undefined ? answer(0) : answer(1, `chmod: ${missing}: No such file or directory\n`)
  }
  const paths = argv.slice(argv.indexOf('--') + 1)
  const [from = '', to = ''] = paths
  if (argv[0] === 'ln') {
    const text = written[from]
    if (to in written) return answer(1, `ln: ${to}: File exists\n`)
    if (text === undefined) return answer(1, `ln: ${from}: No such file or directory\n`)
    written[to] = text
    return answer(0)
  }
  if (argv[0] === 'mv' && isMoveFailing) return answer(1, 'mv: rename failed')
  if (argv[0] === 'mv') written[to] = written[from] ?? ''
  for (const path of argv[0] === 'mv' ? [from] : paths) delete written[path]

  return answer(0)
}

export const isFileLookup = (argv: readonly string[]) => argv[0] === 'sh' && argv[3] === 'sh'

export function fileLookup(argv: readonly string[], exists: (path: string) => boolean) {
  const path = argv[4] ?? ''
  return exists(path) ? answer(0, '', `file\n${path}\nend`) : answer(3)
}

export function psCommand(argv: readonly string[], endedPids: readonly number[], exitCode?: number) {
  const live = (argv[2] ?? '').split(',').filter(pid => !endedPids.includes(Number(pid)))
  return answer(exitCode ?? (live.length > 0 ? 0 : 1), '', live.map(pid => `  ${pid}\n`).join(''))
}
