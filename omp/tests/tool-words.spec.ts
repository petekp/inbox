import { expect, test } from 'bun:test'

import { ompAsk, serverToolIn } from '../src/tool-words'

const titleOf = (tool: string, input: Record<string, unknown> = {}) => ompAsk(tool, input, null).text

test('an approval says what omp wants to do, with the file, page or change it names, and reads whole when the call names none', () => {
  expect(titleOf('bash', { command: 'npm test' })).toBe('omp to run npm test')
  expect(titleOf('bash')).toBe('omp to run a command')
  expect(titleOf('edit', { file_path: 'src/main.ts' })).toBe('omp to edit main.ts')
  expect(titleOf('edit', { input: '[src/app.ts#1a2b]\nDEL 3\n[src/b.ts#0a2b]\n' })).toBe(
    'omp to edit app.ts and 1 more',
  )
  expect(titleOf('edit')).toBe('omp to edit files')
  expect(titleOf('read', { path: 'https://docs.example.com/x' })).toBe('omp to read a page on docs.example.com')
  expect(titleOf('grep', { pattern: 'TODO', path: 'src/main.ts' })).toBe('omp to search files for "TODO" in main.ts')
  expect(titleOf('github', { op: 'pr_push', pr: '42' })).toBe('omp to push its changes to pull request 42 on GitHub')
  expect(titleOf('write', { path: 'proc://build/kill' })).toBe('omp to stop one of its background tasks')
  expect(titleOf('write', { path: 'ssh://box/etc/hosts' })).toBe('omp to write hosts on box')
  expect(titleOf('lsp', { action: 'reload' })).toBe('omp to restart its code lookup tool')
  expect(titleOf('memory_edit')).toBe('omp to change or remove something in its memory')
  expect(titleOf('learn', { skill: { name: 'deploy' } })).toBe(
    'omp to save something to its memory and write the deploy skill',
  )
  expect(titleOf('video_trim')).toBe('omp to use its video trim tool')
})

test('an operation nobody listed is named, and never said to read, search, list or look up', () => {
  const tools = ['github', 'gitlab', 'lsp', 'security_scan', 'debug', 'goal', 'memory_edit', 'manage_skill']
  for (const tool of tools)
    expect(titleOf(tool, { op: 'pr_merge', action: 'pr_merge', repo: 'acme/web', file: 'a.ts' })).not.toMatch(
      /\b(read|search|list|look up)\b/,
    )
  expect(titleOf('github', { op: 'pr_merge', repo: 'acme/web' })).toBe('omp to use GitHub: pr merge')
  expect(titleOf('github', { op: 'run_watch', repo: 'acme/web' })).toBe('omp to read acme/web on GitHub')
})

test('code an approval runs shows under the words for it, and a connected server’s tool names its server', () => {
  expect(ompAsk('eval', { code: 'print(1)' }, null)).toEqual({ text: 'omp to run a script', command: 'print(1)' })
  const listed = [{ name: 'mcp__linear_create_issue', mcpServerName: 'linear', mcpToolName: 'create_issue' }]
  const ask = (tool: string) => ompAsk(tool, {}, serverToolIn(listed, tool)).text
  expect(ask('mcp__linear_create_issue')).toBe('omp to use Linear: create issue')
  expect(ask('mcp__other_tool')).toBe('omp to use its other tool tool')
})
