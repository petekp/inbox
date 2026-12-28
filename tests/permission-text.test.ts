import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { claudeAsk } from '../core/domain/claude-tool-words'

const titleOf = (tool: string, input: Record<string, unknown> = {}) => claudeAsk('Claude', tool, input).text

test('a permission names the file, site, skill or agent its call gives, in words that hold no tool name', () => {
  expect(titleOf('Edit', { file_path: '/repo/docs/README.md' })).toBe('Claude to edit README.md')
  expect(titleOf('Edit')).toBe('Claude to edit files')
  expect(titleOf('WebFetch', { url: 'https://user:pass@docs.example.com/a?key=1' })).toBe(
    'Claude to read a page on docs.example.com',
  )
  expect(titleOf('Monitor', { description: 'Price changes', ws: { url: 'wss://feed.example.com/v1?token=1' } })).toBe(
    'Claude to watch price changes on feed.example.com',
  )
  expect(titleOf('Skill', { skill: 'deploy' })).toBe('Claude to use the deploy skill')
  expect(titleOf('Grep', { pattern: 'TODO', path: '/repo/src' })).toBe('Claude to search files for "TODO" in src')
  expect(titleOf('EnterWorktree')).toBe('Claude to work in a separate copy of the project')
  expect(titleOf('EnterWorktree', { path: '/repo/worktrees/fix-login' })).toBe(
    'Claude to work in a separate copy of the project named fix-login',
  )
  expect(titleOf('ExitWorktree', { action: 'keep' })).toBe('Claude to leave its separate copy of the project')
  expect(titleOf('ExitWorktree', { action: 'remove', discard_changes: true })).toBe(
    'Claude to delete its separate copy of the project and the unsaved work in it',
  )
})

test('a call that does not say which of a tool’s actions it takes gets words that cover them all', () => {
  expect(titleOf('ExitWorktree')).toBe('Claude to leave or delete its separate copy of the project')
  expect(titleOf('RemoteTrigger')).toBe('Claude to read or change your scheduled tasks in the cloud')
  expect(titleOf('Artifact')).toBe('Claude to publish or read your pages on claude.ai')
  expect(titleOf('CronCreate')).toBe('Claude to schedule a task')
  expect(titleOf('CronCreate', { cron: '0 9 * * *', prompt: 'x' })).toBe('Claude to schedule a task that repeats')
})

test('an operation nobody listed is named, and never said to read, search, list or look up', () => {
  const call = { operation: 'purgeAll', action: 'purge_all', method: 'purge_all', filePath: '/repo/a.ts' }
  for (const tool of ['LSP', 'RemoteTrigger', 'Artifact', 'Projects', 'ExitWorktree'])
    expect(titleOf(tool, call)).not.toMatch(/\b(read|search|list|look up)\b/)
  expect(titleOf('RemoteTrigger', call)).toBe('Claude to work with your scheduled tasks in the cloud: purge all')
  expect(titleOf('LSP', { ...call, operation: 'hover' })).toBe('Claude to look up code in a.ts')
})

test('a tool the Inbox has no words for reads as its name in words, and a server’s tool names its server once', () => {
  expect(titleOf('ReviewArtifact')).toBe('Claude to use its review artifact tool')
  expect(titleOf('toString')).toBe('Claude to use its to string tool')
  expect(titleOf('mcp__claude_ai_Linear__create_issue')).toBe('Claude to use Linear: create issue')
  expect(titleOf('mcp__plugin_slack_slack__slack_send_message')).toBe('Claude to use Slack: send message')
})

test('a command shows under its description, else in the title, and no more of it leaves the session than the row shows', () => {
  expect(
    claudeAsk('Claude', 'Bash', { command: 'git push\n  origin main', description: 'Push main to origin.' }),
  ).toEqual({
    text: 'Claude to push main to origin',
    command: 'git push origin main',
  })
  expect(claudeAsk('Claude', 'Bash', { command: 'npm test' })).toEqual({ text: 'Claude to run npm test' })
  expect(claudeAsk('Claude', 'Bash', { command: 'npm test', description: 'Run npm test' })).toEqual({
    text: 'Claude to run npm test',
  })
  const long = claudeAsk('Claude', 'Bash', { command: `echo ${'x'.repeat(200)} TAIL`, description: 'Print it' })
  expect(long.command).toHaveLength(100)
  expect(JSON.stringify(long)).not.toContain('TAIL')
})
