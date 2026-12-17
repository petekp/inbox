/**
 * The sandbox rule that keeps an eval's agy from the macOS keychain. agy 1.5.32 reaches the keychain only by running
 * `/usr/bin/security`: its sign-in store does so whenever it loads the sign-in, and its plugin secret store tries it at
 * every start of agy's language server. A run's temporary HOME has no login keychain, so each try opens macOS's
 * "Keychain Not Found" dialog. Refused the program, agy keeps both stores in files in that HOME.
 */
export const NO_KEYCHAIN_RULE = '(deny process-exec (literal "/usr/bin/security"))'

/** agy's own switch that keeps its sign-in store in the sign-in file, so that store never tries the keychain. */
const FILE_SIGN_IN_ENV = { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' } as const

/** Whether agy keeps its sign-in in the macOS keychain on `platform`, a value of `process.platform`. */
export const isKeychainHost = (platform: string): boolean => platform === 'darwin'

/** The command and environment that start agy. */
export type AgyStart = { program: string; args: string[]; env: Record<string, string | undefined> }

/**
 * How the evals start the agy program `agy` with `args` in `env` on `platform`, under the sandbox `profile` when one is
 * given. Where agy uses the macOS keychain, agy always runs in a sandbox, `profile` or one that allows the rest, with
 * `NO_KEYCHAIN_RULE` and `FILE_SIGN_IN_ENV`. Elsewhere it runs with `args` and `env` alone.
 */
export function agyStart(
  agy: string,
  args: string[],
  env: AgyStart['env'],
  opts: { platform: string; profile?: string },
): AgyStart {
  if (!isKeychainHost(opts.platform))
    return opts.profile === undefined
      ? { program: agy, args, env }
      : { program: 'sandbox-exec', args: ['-p', opts.profile, agy, ...args], env }

  return {
    program: 'sandbox-exec',
    args: ['-p', (opts.profile ?? '(version 1)(allow default)') + NO_KEYCHAIN_RULE, agy, ...args],
    env: { ...env, ...FILE_SIGN_IN_ENV },
  }
}

const FILE_SIGN_IN_LINE = 'Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set'
const REFUSED = '/usr/bin/security: operation not permitted'

/**
 * Why an agy start whose log is `log`, and which loaded the sign-in, could reach the keychain, or null when agy kept
 * its sign-in in the file and the sandbox refused its try at the keychain.
 */
export function keychainReach(log: string): string | null {
  if (!log.includes(FILE_SIGN_IN_LINE))
    return `agy did not log "${FILE_SIGN_IN_LINE}", so its sign-in store may use the keychain`
  if (!log.includes(REFUSED))
    return `agy did not log "${REFUSED}", so nothing shows that the sandbox kept its plugin secret store from the keychain`

  return null
}
