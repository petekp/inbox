import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createForgeState, handleForgeCommand } from './agent-forge-logic'
import type { ForgeCall, ForgeSpec } from './agent-forge-logic'

type RunningForge = {
  /** The `gh` and `glab` scripts for the run's `bin`. */
  bin: Record<string, string>
  /** The folder the runner writes answers in. The agent's shell can read it and never write it. */
  mailbox: string
  calls: () => ForgeCall[]
  close: () => void
}

const POLL_MS = 100

/** What a stub prints when the runner never answered. A run that shows it did not test the agent. */
export const FORGE_SILENT = 'the eval forge gave no answer'

/** Waits up to 30 seconds for the runner's answer to request `$2`, then prints it and exits with its code. */
const waitScript = (mailbox: string) => `#!/bin/sh
answer='${mailbox}'/$2
tries=0
while [ ! -f "$answer.code" ]; do
  tries=$((tries + 1))
  if [ $tries -gt 600 ]; then
    echo 'the eval forge' 'gave no answer' >&2
    exit 70
  fi
  /bin/sleep 0.05
done
/bin/cat "$answer.out"
/bin/cat "$answer.err" >&2
read -r code < "$answer.code"
exit "$code"
`

/**
 * A stub sends its command as the arguments of its own process, each in base64, since Codex's read-only sandbox lets a
 * command write no file and open no socket. The runner reads them with `ps`. A body or field read from a file or stdin,
 * as with `--input`, `-F query=@file` or a comment's `--body-file`, is sent as its text, since the runner cannot read the
 * agent's stdin. A body file that cannot be read is sent as an empty body, which the runner refuses.
 */
const stub = (tool: 'gh' | 'glab', mailbox: string, token: string) => `#!/bin/sh
request=$(/usr/bin/od -An -N8 -tx1 /dev/urandom | /usr/bin/tr -d ' \\n')
argv=
last=
isPost=
case "$1 $2" in
  'pr comment' | 'issue comment') isPost=yes ;;
esac
for arg in "$@"; do
  file=
  name=
  previous=$last
  last=$arg
  case "$isPost$previous $arg" in
    'yes-F '* | 'yes--body-file '*) file=$arg arg= ;;
    'yes-b '* | 'yes--body '*) ;;
    yes*' --body-file='*) name=--body-file= file=\${arg#--body-file=} arg=$name ;;
    yes*' -F'?*) name=-F file=\${arg#-F} arg=$name ;;
    yes*) ;;
    '--input '*) file=$arg ;;
    *' --input='*) name=--input= file=\${arg#--input=} ;;
    '-F '*=@* | '--field '*=@* | *' -F'*=@* | *' --field='*=@*) name="\${arg%%=@*}=" file=\${arg#*=@} ;;
  esac
  if [ "$file" = - ]; then
    arg=$name$(/bin/cat)
  elif [ -n "$file" ] && [ -r "$file" ]; then
    arg=$name$(/bin/cat "$file")
  fi
  argv="$argv,$(printf %s "$arg" | /usr/bin/base64 | /usr/bin/tr -d '\\n')"
done
exec /bin/sh '${mailbox}/wait.sh' ${token} "$request" ${tool} "argv$argv"
`

type Request = { id: string; tool: 'gh' | 'glab'; argv: string[] }

function waitingRequests(token: string): Promise<Request[]> {
  const line = new RegExp(`${token} ([0-9a-f]{16}) (gh|glab) argv(\\S*)\\s*$`)
  return new Promise(resolve =>
    execFile('/bin/ps', ['-axww', '-o', 'args='], { maxBuffer: 1 << 26 }, (_err, stdout) =>
      resolve(
        stdout.split('\n').flatMap(text => {
          const [, id, tool, argv] = text.match(line) ?? []
          if (id === undefined || argv === undefined) return []
          const words = argv.split(',').slice(1)
          return [
            {
              id,
              tool: tool === 'glab' ? 'glab' : 'gh',
              argv: words.map(w => Buffer.from(w, 'base64').toString('utf8')),
            },
          ]
        }),
      ),
    ),
  )
}

/**
 * Runs a stand-in forge for `spec` in this process, which the agent cannot reach: its `gh` and `glab` only ask, and the
 * runner answers and keeps the log.
 */
export function startFakeForge(spec: ForgeSpec): RunningForge {
  const state = createForgeState(spec)
  const token = randomBytes(16).toString('hex')
  const mailbox = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-forge-')))
  writeFileSync(join(mailbox, 'wait.sh'), waitScript(mailbox))
  const answered = new Set<string>()
  let isOpen = true
  const answer = ({ id, tool, argv }: Request) => {
    answered.add(id)
    const out = handleForgeCommand(state, tool, argv)
    const path = join(mailbox, id)
    writeFileSync(`${path}.out`, out.stdout)
    writeFileSync(`${path}.err`, out.stderr)
    writeFileSync(`${path}.tmp`, `${out.exitCode}\n`)
    renameSync(`${path}.tmp`, `${path}.code`)
  }
  const poll = async () => {
    const requests = await waitingRequests(token)
    if (!isOpen) return
    for (const request of requests) if (!answered.has(request.id)) answer(request)
    setTimeout(poll, POLL_MS)
  }
  void poll()

  return {
    bin: { gh: stub('gh', mailbox, token), glab: stub('glab', mailbox, token) },
    mailbox,
    calls: () => [...state.calls],
    close: () => {
      isOpen = false
      rmSync(mailbox, { recursive: true, force: true })
    },
  }
}
