/**
 * The sandbox rule that keeps an eval's agy from the macOS keychain. agy 1.5.32 reaches the keychain only by running
 * `/usr/bin/security`: its sign-in store does so whenever it loads the sign-in, and its plugin secret store tries it at
 * every start of agy's language server. A run's temporary HOME has no login keychain, so each try opens macOS's
 * "Keychain Not Found" dialog. Refused the program, agy keeps both stores in files in that HOME.
 */
export const NO_KEYCHAIN_RULE = '(deny process-exec (literal "/usr/bin/security"))'

/** agy's own switch that keeps its sign-in store in the sign-in file, so that store never tries the keychain. */
export const FILE_SIGN_IN_ENV = { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' } as const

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
