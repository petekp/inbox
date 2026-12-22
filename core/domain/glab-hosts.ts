import type { Run } from './gh'

/**
 * Prints what glab reads to know its GitLab hosts, without tokens: the host in `GITLAB_HOST`, `GITLAB_URI` or `GL_HOST`, then the
 * key lines of glab's config file that hold no value, and its `ssh_host` lines. It reads the first config file glab
 * would, in glab's order: `$GLAB_CONFIG_DIR` alone when set, else `~/.config/glab-cli`, else the XDG config folder and
 * then the system folders, as glab's `SearchConfigFile` does.
 */
const READ_GLAB_HOSTS = `
for h in "$GITLAB_HOST" "$GITLAB_URI" "$GL_HOST"; do [ -n "$h" ] && echo "env $h"; done
if [ "$(uname)" = Darwin ]; then
  home_dir="$HOME/Library/Application Support"
  sys_dirs="$HOME/Library/Preferences:/Library/Application Support:/Library/Preferences"
else
  home_dir="$HOME/.config"
  sys_dirs="/etc/xdg"
fi
if [ -n "$GLAB_CONFIG_DIR" ]; then dirs="$GLAB_CONFIG_DIR"
else dirs="$HOME/.config/glab-cli:\${XDG_CONFIG_HOME:-$home_dir}/glab-cli"
  old_ifs="$IFS"; IFS=:
  for d in \${XDG_CONFIG_DIRS:-$sys_dirs}; do dirs="$dirs:$d/glab-cli"; done
  IFS="$old_ifs"
fi
old_ifs="$IFS"; IFS=:
for d in $dirs; do
  if [ -f "$d/config.yml" ]; then
    awk '/^[[:space:]]*[^[:space:]#][^[:space:]]*:([[:space:]]*|[[:space:]]+#.*)$/ || /^[[:space:]]*ssh_host:/ {
      sub(/[[:space:]]+#.*$/, ""); print
    }' "$d/config.yml"
    exit 0
  fi
done
`

/** A host as glab compares it: lower case, without a scheme, a port or slashes. */
const hostKey = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')

const unquoted = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, '$2')

/**
 * The GitLab hosts glab knows, as glab's remote resolver counts them: gitlab.com, each host of the `hosts` map in its
 * config, and the host in `GITLAB_HOST`, `GITLAB_URI` or `GL_HOST`. `ssh` maps a host's `ssh_host` to the host, since glab reads a
 * remote on that SSH host as on the host. `isRead` is false when the read failed, which leaves only gitlab.com.
 */
export type GlabHosts = { hosts: Set<string>; ssh: Map<string, string>; isRead: boolean }

function glabHostsOf(printed: string): Omit<GlabHosts, 'isRead'> {
  const hosts = new Set(['gitlab.com'])
  const ssh = new Map<string, string>()
  const lines = printed.split('\n')
  for (const line of lines) if (line.startsWith('env ')) hosts.add(hostKey(line.slice(4)))
  const start = lines.findIndex(line => /^hosts:\s*$/.test(line))
  if (start === -1) return { hosts, ssh }
  const indentOf = (line: string) => line.length - line.trimStart().length
  const under: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '') continue
    if (indentOf(line) === 0) break
    under.push(line)
  }
  const hostIndent = Math.min(...under.map(indentOf))
  let current: string | null = null
  for (const line of under) {
    const isHostKey = indentOf(line) === hostIndent
    if (isHostKey) current = hostKey(unquoted(line.trim().replace(/:\s*$/, '')))
    if (isHostKey && current) hosts.add(current)
    const sshHost = /^\s*ssh_host:\s*(.+)$/.exec(line)?.[1]
    if (!isHostKey && current && sshHost) ssh.set(hostKey(unquoted(sshHost)), current)
  }

  return { hosts, ssh }
}

/** The GitLab hosts glab knows, read in `folder`. */
export async function glabHostsIn(run: Run, folder: string): Promise<GlabHosts> {
  const r = await run(['sh', '-c', READ_GLAB_HOSTS], { cwd: folder, timeoutMs: 5000 })

  return { ...glabHostsOf(r.code === 0 ? r.stdout : ''), isRead: r.code === 0 }
}

/**
 * The host ssh connects to for `alias`, from `ssh -G`, which prints ssh's config for a host without connecting. glab
 * reads a remote on an SSH host it does not know through ssh's config the same way. Null when ssh gives none.
 */
export async function sshHostnameIn(run: Run, folder: string, alias: string): Promise<string | null> {
  if (alias.startsWith('-')) return null
  const r = await run(['ssh', '-G', alias], { cwd: folder, timeoutMs: 5000 })
  const hostname = r.code === 0 ? /^hostname\s+(\S+)\s*$/m.exec(r.stdout)?.[1] : undefined

  return hostname ? hostKey(hostname) : null
}
