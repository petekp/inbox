import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { EMPTY } from '../../core/domain/ledger'
import { inboxText } from '../../core/domain/inbox-text'
import { parseStatus } from '../../core/domain/status'
import { GOAL_HELD_MS, GOAL_LEFT_SUBJECTS } from '../../core/domain/status-limits'
import { applyStatus } from '../../core/domain/status-ops'
import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { recorded } from '../../core/runtime/session-presses'
import { viewOf } from '../src/core'
import { handleHook } from '../src/hook'
import type { HookDeps } from '../src/hook-deps'
import { readState, updateState } from '../src/state'
import { CODEX } from '../src/texts'
import { hookDeps, input, tempDir } from './helpers'

test('a session starts with the guidance, records the prompt, and ends the turn into the update', async () => {
  const dir = tempDir()
  const root = tempDir()
  const transcript = join(tempDir(), 'rollout.jsonl')
  const deps = hookDeps(dir)

  const start = await handleHook(
    input('SessionStart', { cwd: root, source: 'startup', transcript_path: transcript }),
    deps,
  )
  assert.match(JSON.stringify(start), /mcp__inbox__record/)
  const started = await readState(dir, 's1')
  assert.equal(started.root, root)
  assert.equal(started.cliPath, '/apps/codex')
  assert.equal(
    await handleHook(input('SessionStart', { cwd: root, source: 'resume', transcript_path: transcript }), deps),
    null,
  )

  await handleHook(input('UserPromptSubmit', { prompt: 'Run the tests', turn_id: 't1' }), deps)
  assert.equal(
    await handleHook(
      input('Stop', {
        turn_id: 't1',
        transcript_path: transcript,
        last_assistant_message: 'All tests pass.',
      }),
      deps,
    ),
    null,
  )
  const ended = await readState(dir, 's1')
  assert.equal(ended.pending[0]?.ex.person, 'Run the tests')
  assert.equal(ended.pending[0]?.ex.reply, 'All tests pass.')
  assert.deepEqual(deps.updates, ['s1'])
})

test('a hook without CODEX_CLI_PATH saves the CLI the app names in CODEX_APP_RUNTIME_CLI_PATH, and CODEX_CLI_PATH wins when both are set', async () => {
  const dir = tempDir()
  const transcript = join(tempDir(), 'rollout.jsonl')
  const start = (id: string, env: NodeJS.ProcessEnv) =>
    handleHook(input('SessionStart', { session_id: id, cwd: tempDir(), transcript_path: transcript }), {
      ...hookDeps(dir),
      env,
    })

  await start('app', { CODEX_APP_RUNTIME_CLI_PATH: '/app/codex' })
  await start('override', { CODEX_CLI_PATH: '/person/codex', CODEX_APP_RUNTIME_CLI_PATH: '/app/codex' })
  await start('unnamed', {})

  assert.equal((await readState(dir, 'app')).cliPath, '/app/codex')
  assert.equal((await readState(dir, 'override')).cliPath, '/person/codex')
  assert.equal((await readState(dir, 'unnamed')).cliPath, null)
})

test('a start after compaction carries the Status head and where each open subject stands', async () => {
  const dir = tempDir()
  const deps = hookDeps(dir)
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), deps)
  await updateState(dir, 's1', s => ({
    ...s,
    ledger: {
      ...s.ledger,
      updates: 1,
      overview: applyStatus(
        null,
        parseStatus('HEAD: Adding caching | Caching answers to cut load\nNEW: queued | Cache | Redis or memory')!,
        1,
        new Set(),
      )!,
    },
  }))
  const context = JSON.stringify(await handleHook(input('SessionStart', { cwd: '/repo', source: 'compact' }), deps))
  assert.match(context, /Working on: Adding caching/)
  assert.match(context, /- Cache: Redis or memory \(queued\)/)
})

test('a main-agent prompt starts a turn that runs until Stop or a start that is not a compact, and a subagent prompt does not', async () => {
  const dir = tempDir()
  const deps = hookDeps(dir)
  const now = async () => ((await readState(dir, 's1')).presence.isTurnRunning ? 'running' : null)

  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), deps)
  await handleHook(input('UserPromptSubmit', { prompt: 'Look around', agent_id: 'a1' }), deps)
  assert.equal(await now(), null)
  await handleHook(input('UserPromptSubmit', { prompt: 'Ship it', turn_id: 't1' }), deps)
  assert.equal(await now(), 'running')
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'compact' }), deps)
  assert.equal(await now(), 'running')
  await handleHook(input('Stop', { last_assistant_message: '', turn_id: 't1' }), deps)
  assert.equal(await now(), null)

  await handleHook(input('UserPromptSubmit', { prompt: 'Ship it again', turn_id: 't2' }), deps)
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'resume' }), deps)
  assert.equal(await now(), null)
})

test('a main-agent prompt no press sent counts as typed, and a press’s message and a subagent prompt do not', async () => {
  const dir = tempDir()
  let clock = 1000
  const deps = hookDeps(dir, () => clock)
  const typedAt = async () => (await readState(dir, 's1')).presence.lastTypedMessageAt
  const answer = 'Re "Ship it?": Yes'

  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), deps)
  await updateState(dir, 's1', s => ({
    ...s,
    sent: [
      {
        text: answer,
        press: { id: 'i1', action: 'answer' },
        at: 900,
        row: 'i1',
        queuedId: null,
        pressedAt: 900,
        deliveryId: 'd1',
        phase: 'accepted',
      },
    ],
  }))
  clock = 2000
  await handleHook(input('UserPromptSubmit', { prompt: answer, turn_id: 't1' }), deps)
  clock = 3000
  await handleHook(input('UserPromptSubmit', { prompt: 'Look around', agent_id: 'a1' }), deps)
  assert.equal(await typedAt(), null)

  clock = 4000
  await handleHook(input('UserPromptSubmit', { prompt: 'Ship the docs too', turn_id: 't2' }), deps)
  assert.equal(await typedAt(), 4000)
})

test('a turn and the PRs it names count as the person’s when Codex says they started it, and not when a schedule, another agent or a subagent did', async () => {
  const dir = tempDir()
  const deps = hookDeps(dir)
  const personTurns = async () => (await readState(dir, 's1')).ledger.personTurns
  const personPrs = async () => (await readState(dir, 's1')).ledger.personPrs
  const turn = async (id: string, prompt: string, attribution: Record<string, unknown> | undefined) => {
    const transcript_path = join(tempDir(), 'rollout.jsonl')
    const payload = { type: 'task_started', turn_id: id, turn_attribution: attribution }
    writeFileSync(transcript_path, JSON.stringify({ type: 'event_msg', payload }))
    await handleHook(input('UserPromptSubmit', { prompt, turn_id: id, transcript_path }), deps)
    await handleHook(input('UserPromptSubmit', { prompt: 'Look around', agent_id: 'a1', turn_id: `${id}-a` }), deps)
    await handleHook(input('Stop', { last_assistant_message: 'Done.', turn_id: id, transcript_path }), deps)
  }

  await turn('t1', 'Check globex/site#45', { turn_trigger: 'automation_heartbeat_scheduled', parent_turn_id: null })
  await turn('t2', '<hc from="t9">CI is green</hc>', { turn_trigger: 'composer', parent_turn_id: null })
  await turn('t3', 'Check the build', { turn_trigger: 'composer', parent_turn_id: 't0' })
  await turn('t4', 'Check the build', { turn_trigger: 'queue', parent_turn_id: null })
  await turn('t5', 'Check the build', undefined)
  assert.deepEqual(await personTurns(), [])
  assert.equal(await personPrs(), undefined)

  await turn('t6', 'Ship globex/site#46 too', { turn_trigger: 'composer', parent_turn_id: null })
  assert.equal((await personTurns()).length, 1)
  assert.deepEqual(await personPrs(), ['globex/site#46'])
})

test('a PR the person dismissed comes back when they ask, though another message of theirs joins or cuts off the turn, and not when a schedule asked', async () => {
  const mark = 'pr:acme/app#31'
  const typed = { turn_trigger: 'composer', parent_turn_id: null }
  const scheduled = { turn_trigger: 'automation_heartbeat_scheduled', parent_turn_id: null }
  const after = async (attributions: Record<string, unknown>, nextTurn: string) => {
    const dir = tempDir()
    const deps = hookDeps(dir)
    const transcript_path = join(tempDir(), 'rollout.jsonl')
    const started = Object.entries(attributions).map(([turn_id, turn_attribution]) =>
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id, turn_attribution } }),
    )
    writeFileSync(transcript_path, started.join('\n'))
    await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), deps)
    await updateState(dir, 's1', s => ({
      ...s,
      lastActions: { [mark]: { kind: 'mark', action: 'pr-dismiss', text: 'Dismissed', at: 1, turnsStarted: 0 } },
    }))
    const prompt = 'Put https://github.com/acme/app/pull/31 back'
    await handleHook(input('UserPromptSubmit', { prompt, turn_id: 't1', transcript_path }), deps)
    await handleHook(input('UserPromptSubmit', { prompt: 'Go on', turn_id: nextTurn, transcript_path }), deps)
    const last_assistant_message = 'https://github.com/acme/app/pull/31 is back.'
    await handleHook(input('Stop', { last_assistant_message, turn_id: nextTurn, transcript_path }), deps)
    const { ledger, lastActions } = await readState(dir, 's1')

    return { prs: ledger.prs, isDismissed: mark in lastActions, personTurns: ledger.personTurns.length }
  }

  const isBack = { prs: ['acme/app#31'], isDismissed: false, personTurns: 2 }
  assert.deepEqual(await after({ t1: typed }, 't1'), isBack)
  assert.deepEqual(await after({ t1: typed, t2: typed }, 't2'), isBack)
  assert.deepEqual(await after({ t1: scheduled, t2: typed }, 't2'), { prs: [], isDismissed: true, personTurns: 1 })
})

test('each hook records that it ran, with the turn UserPromptSubmit saw, and the tab reads the session as heard', async () => {
  const dir = tempDir()
  let clock = 1000
  const deps = hookDeps(dir, () => clock)
  const heard = async () => (await readState(dir, 's1')).heard
  assert.equal(viewOf(await readState(dir, 's1'), clock).heard, 'none')

  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), deps)
  assert.deepEqual(await heard(), {
    startAt: 1000,
    promptAt: null,
    prompts: 0,
    promptTurns: [],
    stopAt: null,
    stops: 0,
    promptMissedAt: null,
  })
  clock = 2000
  await handleHook(input('UserPromptSubmit', { prompt: 'Hi', turn_id: 't1' }), deps)
  assert.deepEqual(
    { ...(await heard()), startAt: undefined },
    {
      startAt: undefined,
      promptAt: 2000,
      prompts: 1,
      promptTurns: ['t1'],
      stopAt: null,
      stops: 0,
      promptMissedAt: null,
    },
  )
  await handleHook(input('UserPromptSubmit', { prompt: 'Review', turn_id: 'a1', agent_id: 'agent-1' }), deps)
  assert.deepEqual([(await heard()).prompts, (await heard()).promptTurns], [1, ['t1']])
  clock = 3000
  await handleHook(input('Stop', { turn_id: 't1', last_assistant_message: '' }), deps)
  const h = await heard()
  assert.deepEqual([h.stopAt, h.stops], [3000, 1])
  assert.equal(viewOf(await readState(dir, 's1'), clock).heard, 'heard')
})

test('a session takes its folder from the rollout, and the branch and GitHub remote that folder has at its start and at each turn’s end', async () => {
  const dir = tempDir()
  const folder = tempDir()
  const transcript = join(tempDir(), 'rollout.jsonl')
  writeFileSync(transcript, `${JSON.stringify({ type: 'session_meta', payload: { cwd: folder } })}\n`)
  let branch = 'main'
  const deps = hookDeps(dir)
  deps.run = async (args, { cwd }) =>
    cwd !== folder
      ? { code: 1, stdout: '', stderr: 'not a repository' }
      : args.join(' ') === 'git branch --show-current'
        ? { code: 0, stdout: `${branch}\n`, stderr: '' }
        : args.join(' ') === 'git remote -v'
          ? { code: 0, stdout: 'origin\thttps://github.com/acme/greet.git (fetch)\n', stderr: '' }
          : { code: 1, stdout: '', stderr: 'unknown command' }
  const place = async () => (await readState(dir, 's1')).place

  await handleHook(input('SessionStart', { cwd: folder, source: 'startup', transcript_path: transcript }), deps)
  assert.deepEqual(await place(), { folder, branch: 'main', repo: 'acme/greet' })
  branch = 'fix-login'
  await handleHook(input('UserPromptSubmit', { prompt: 'Switch', turn_id: 't1', transcript_path: transcript }), deps)
  await handleHook(input('Stop', { turn_id: 't1', cwd: folder, transcript_path: transcript }), deps)
  assert.deepEqual(await place(), { folder, branch: 'fix-login', repo: 'acme/greet' })
})

test('hooks do nothing in a codex exec run or an ephemeral thread', async () => {
  const dir = tempDir()
  const deps = hookDeps(dir)
  const transcript = join(tempDir(), 'rollout.jsonl')
  writeFileSync(
    transcript,
    `${JSON.stringify({ type: 'session_meta', payload: { originator: 'codex_exec', source: 'exec' } })}\n`,
  )
  const out = await handleHook(input('SessionStart', { cwd: '/', transcript_path: transcript }), deps)
  assert.equal(out, null)
  assert.equal((await readState(dir, 's1')).root, '')

  for (const event of ['SessionStart', 'UserPromptSubmit', 'Stop'])
    assert.equal(
      await handleHook(
        input(event, {
          cwd: '/',
          transcript_path: null,
          prompt: 'Suggest the next message',
          last_assistant_message: 'Fix the failing test.',
        }),
        deps,
      ),
      null,
    )
  assert.equal((await readState(dir, 's1')).root, '')
  assert.deepEqual(deps.updates, [])
})

test('the inbox line Codex reads names the Inbox tab, never the mod’s /inbox pane', () => {
  const ledger = {
    ...EMPTY,
    items: [
      {
        id: 'i1',
        kind: 'question' as const,
        label: null,
        from: 'record' as const,
        ask: 'Ship it?',
        options: ['Yes'],
        rec: null,
        helps: [],
        turn: 1,
        at: 1,
      },
    ],
  }
  for (const isOpen of [true, false]) {
    const text = inboxText(CODEX, ledger, isOpen)
    assert.match(text, /Inbox tab/)
    assert.doesNotMatch(text, /\/inbox|pane/)
  }
})

test('a hook whose environment names no CLI saves the codex among its ancestors, and keeps the one a session saved', async () => {
  const dir = tempDir()
  const transcript = join(tempDir(), 'rollout.jsonl')
  const table: Record<string, string> = { '7': '8 /bin/zsh', '8': '1 /apps/ChatGPT.app/codex-cli/bin/codex' }
  const run: HookDeps['run'] = async args => ({ code: 0, stdout: `${table[args.at(-1) ?? ''] ?? ''}\n`, stderr: '' })
  const start = (id: string) =>
    handleHook(input('SessionStart', { session_id: id, cwd: tempDir(), transcript_path: transcript }), {
      ...hookDeps(dir),
      env: {},
      run,
      parentPid: 7,
    })

  await start('first')
  await updateState(dir, 'second', s => ({ ...s, cliPath: '/saved/codex' }))
  await start('second')

  assert.equal((await readState(dir, 'first')).cliPath, '/apps/ChatGPT.app/codex-cli/bin/codex')
  assert.equal((await readState(dir, 'second')).cliPath, '/saved/codex')
})

test("a delegate session's prompt reads where its questions and tasks go, and another session's prompt does not", async () => {
  const delegated = hookDeps(tempDir())
  delegated.delegate = async () => ({ parent: 't1' })
  const prompt = input('UserPromptSubmit', { prompt: 'Fix the parser', turn_id: 't1' })

  assert.match(
    JSON.stringify(await handleHook(prompt, delegated)),
    /This is a delegate session: record only findings, and send questions and tasks to the session in Herdr terminal t1, with `hc send t1`\./,
  )
  assert.equal(await handleHook(prompt, hookDeps(tempDir())), null)
})

test('after a compaction, a prompt never lists a close the agent read before as new, and lists a later close as new', async () => {
  const dir = tempDir()
  const deps = hookDeps(dir)
  const closed = (id: string, ask: string, outcome: string) =>
    ({ id, kind: 'question', ask, outcome, how: 'answered', at: 1 }) as const
  const read = closed('i1', 'Which cache should the API use?', 'Redis')
  const later = closed('i2', 'Which database?', 'Postgres')
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), deps)
  await updateState(dir, 's1', s => ({
    ...s,
    ledger: { ...s.ledger, closed: [read] },
    told: { inbox: inboxText(CODEX, { ...s.ledger, closed: [read] }, false), closed: ['i1'] },
  }))
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'compact' }), deps)
  await updateState(dir, 's1', s => ({ ...s, ledger: { ...s.ledger, closed: [later, ...s.ledger.closed] } }))
  const out = await handleHook(input('UserPromptSubmit', { prompt: 'Go on', turn_id: 't2' }), deps)
  const context = (out?.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? ''
  const listedAsNew = context.split('Closed since you last read the inbox:')[1] ?? ''

  assert.match(listedAsNew, /^\n- "Which database\?" → Postgres/)
  assert.doesNotMatch(listedAsNew, /Which cache/)
})

test('the main agent, not a subagent, reads that the work left the milestones it set', async () => {
  const dir = tempDir()
  const leftAt = 60_000 + GOAL_HELD_MS
  const deps = hookDeps(dir, () => leftAt + 60_000)
  await handleHook(input('SessionStart', { cwd: tempDir(), source: 'startup' }), deps)
  const milestones = [{ name: 'Export' }, { name: 'Import' }]
  const otherWork = Array.from({ length: GOAL_LEFT_SUBJECTS }, (_, at) => `NEW: working | Site page ${at} | drafting`)
  const unlinked = otherWork.map((line, at) => `${line}\nSERVES: s${at + 1} | -`).join('\n')
  const moved = parseStatus(unlinked)
  assert.ok(moved)
  await updateState(dir, 's1', s => {
    const args = { goal: 'Notes 3.0 in the store', milestones }
    const { ledger, ...rest } = recorded(CODEX, s, 'set_milestones', args, 60_000, TOOL_FIELDS, null).state
    return {
      ...rest,
      ledger: { ...ledger, overview: applyStatus(ledger.overview, moved, leftAt, new Set()) },
    }
  })

  const sub = await handleHook(input('UserPromptSubmit', { prompt: 'Look around', agent_id: 'a1' }), deps)
  const main = await handleHook(input('UserPromptSubmit', { prompt: 'Go on', turn_id: 't1' }), deps)

  assert.doesNotMatch(JSON.stringify(sub), /look out of date/)
  assert.match(JSON.stringify(main), /look out of date/)
})
