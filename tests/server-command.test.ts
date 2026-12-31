import { expect } from 'claude-code/testing'
import { isServerCommand, leavesWork } from '../core/domain/server-command'
import { test } from './test-with-timeout'

const SERVERS = [
  'npm run dev',
  'npm --prefix web run dev -- --port 4000',
  'cd app && PORT=3000 pnpm dev > /tmp/dev.log 2>&1 &',
  'yarn dev | tee dev.log',
  'nohup bun run serve &> serve.log',
  'npm --prefix web --workspace app run dev',
  'npx vite --host',
  'node_modules/.bin/next dev',
  'source .venv/bin/activate && uv run uvicorn app:app --reload',
  'python3 -m http.server 8000',
  'python manage.py runserver',
  'bin/rails server -p 3001',
  'pnpm --filter web dev --open',
  'pnpm -w dev',
]

const MAY_END = [
  'npm test',
  'npm start',
  'npm run build',
  'npm run dev:check',
  'npx vite build',
  'next build && next start',
  'npm run dev & npm test',
  'npm run dev & sleep 5; curl localhost:3000',
  'npm run dev -- $(npm test)',
  'bash -lc "npm run dev && npm test"',
  "node <<'EOF'\nnpm run dev\nEOF",
  'echo "npm run dev"',
  'grep -rn "npm run dev" docs',
  'cargo test',
  'source ./run-tests.sh && npm run dev',
  'MSG="now serve it" pytest',
  'npx storybook dev --smoke-test',
  'pnpm dev e2e',
  'pnpm -w test dev',
  'turbo run dev typecheck',
  'npm run dev -- --run e2e',
  'npm run dev -- --help',
  'gunicorn app:app -D',
  './scripts/serve',
  'npm run dev \\\n && npm test',
  'cd app # && npm run dev',
  'cd app',
  '',
]

test('a command counts as a server only when it starts one and does nothing else that takes time', () => {
  expect(SERVERS.filter(command => !isServerCommand(command))).toEqual([])
  expect(MAY_END.filter(isServerCommand)).toEqual([])
})

test('work is left when any command may end, or has no name', () => {
  expect(leavesWork([])).toBe(false)
  expect(leavesWork(['npm run dev', 'npx vite'])).toBe(false)
  expect(leavesWork(['npm run dev', 'npm test'])).toBe(true)
  expect(leavesWork(['npm run dev', null])).toBe(true)
})
