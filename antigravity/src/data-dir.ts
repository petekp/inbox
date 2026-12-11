import { homedir } from 'node:os'
import { join } from 'node:path'

/** The person's agy folder, which holds their sign-in, conversations and logs. */
export const agyCliDir = (env: NodeJS.ProcessEnv): string => join(env.HOME || homedir(), '.gemini', 'antigravity-cli')

/** The folder the inbox model call names with `agy acp --gemini-dir`, inside the plugin's data folder. */
export const modelGeminiDir = (dir: string): string => join(dir, 'model', 'gemini')

/**
 * The plugin's data folder. agy gives hooks and MCP servers `PLUGIN_DATA`, and the update process inherits it from the
 * hook that starts it. `INBOX_DATA` overrides it for a test.
 */
export function dataDir(env: NodeJS.ProcessEnv): string {
  return env.INBOX_DATA || env.PLUGIN_DATA || join(agyCliDir(env), 'plugin_data', 'inbox')
}
