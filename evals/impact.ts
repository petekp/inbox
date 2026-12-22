import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { GoalPartId } from '../core/domain/status-prompt-goal'
import type { Agent as AgentName } from './agent-checks'
import type { CaseFile } from './agent-press'
import type { ControlSlice } from './compare-slice'
import { selectCompareScope, SENTINEL_CAP } from './impact-sentinels'
import type { CompareSuite, ScopedBlock } from './impact-sentinels'
import type { Agent as ModelAgent } from './model-agents'
import type { Case as ModelCase } from './model-case'
import type { Replay } from './status-replay'

const MODEL_AGENTS: readonly ModelAgent[] = ['claude', 'codex', 'agy']
const AGENT_HOSTS: readonly AgentName[] = ['claude', 'codex', 'omp', 'agy']

const MODEL_DOMAIN_FILES = new Set([
  'core/domain/reply-parse.ts',
  'core/domain/reply-parse-help.ts',
  'core/domain/ledger-update.ts',
  'core/domain/ledger-close.ts',
  'core/domain/conversation.ts',
  'core/domain/ledger.ts',
  'core/domain/inbox-text.ts',
  'core/domain/catch-up-text.ts',
  'core/runtime/record-tool.ts',
])

const AGENT_DOMAIN_FILES = new Set([
  'core/runtime/tools.ts',
  'core/runtime/tool-answer.ts',
  'core/runtime/session-presses.ts',
  'core/domain/question-checks.ts',
  'core/domain/tool-schemas.ts',
  'core/domain/inbox-text.ts',
  'core/domain/press-messages.ts',
  'core/domain/prs.ts',
])

const STATUS_DOMAIN_FILES = new Set([
  'core/domain/status.ts',
  'core/domain/status-ops.ts',
  'core/domain/status-goal-ops.ts',
  'core/domain/status-goal-gate.ts',
  'core/domain/status-head-ops.ts',
  'core/domain/status-retry.ts',
  'core/domain/status-retry-activity.ts',
  'core/domain/status-retry-goal.ts',
  'core/domain/status-retry-names.ts',
  'core/domain/status-freshness.ts',
  'core/domain/status-children.ts',
  'core/domain/status-limits.ts',
  'core/domain/status-next-goal.ts',
  'core/domain/status-plan-rules.ts',
  'core/domain/status-prompt.ts',
  'core/domain/status-prompt-goal.ts',
  'core/runtime/status-records.ts',
  'core/runtime/session-status.ts',
])

const EMBEDDED_LEDGER_FILES = new Set([
  'core/domain/ledger-prompt.ts',
  'core/domain/ledger-update.ts',
  'core/domain/reply-parse.ts',
  'core/domain/reply-parse-help.ts',
  'core/domain/catch-up-text.ts',
  'core/domain/conversation.ts',
])

function gitLines(root: string, args: string[]): string[] {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  if (r.status !== 0) return []
  return r.stdout
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
}

function changedFilesSince(root: string, controlSha: string): Set<string> {
  const diff = gitLines(root, ['diff', '--name-only', controlSha])
  const untracked = gitLines(root, ['ls-files', '--others', '--exclude-standard'])
  return new Set([...diff, ...untracked])
}

/** Reads every JSON case by name from `folder` at `sha` so per-case edits are isolated even inside multi-case files. */
function gitCasesByName(root: string, sha: string, folder: string): Map<string, string> {
  const files = gitLines(root, ['ls-tree', '--name-only', `${sha}:${folder}`]).filter(f => f.endsWith('.json'))
  const map = new Map<string, string>()
  for (const file of files) {
    const r = spawnSync('git', ['-C', root, 'show', `${sha}:${folder}/${file}`], { encoding: 'utf8' })
    if (r.status !== 0) continue
    try {
      const parsed: unknown = JSON.parse(r.stdout)
      const list = Array.isArray(parsed) ? parsed : [parsed]
      for (const item of list) {
        if (item && typeof item === 'object' && 'name' in item && typeof item.name === 'string') {
          map.set(item.name, JSON.stringify(item))
        }
      }
    } catch {}
  }
  return map
}

function directReplayEdits(root: string, changedFiles: ReadonlySet<string>, replays: readonly Replay[]): string[] {
  const editedFiles = [...changedFiles].filter(f => f.startsWith('evals/replays/') && f.endsWith('.ts'))
  if (editedFiles.length === 0) return []
  const fileTexts = new Map<string, string>()
  for (const rel of editedFiles) {
    const abs = join(root, rel)
    if (existsSync(abs)) fileTexts.set(rel, readFileSync(abs, 'utf8'))
  }
  const direct: string[] = []
  for (const r of replays) {
    if (changedFiles.has(`evals/replays/${r.name}.ts`)) {
      direct.push(r.name)
      continue
    }
    const quotedSingle = `name: '${r.name}'`
    const quotedDouble = `name: "${r.name}"`
    for (const text of fileTexts.values()) {
      if (text.includes(quotedSingle) || text.includes(quotedDouble)) {
        direct.push(r.name)
        break
      }
    }
  }
  return direct
}

type DetectImpactOptions = {
  root: string
  controlSha: string
  control: ControlSlice
  candidate: ControlSlice
  suites: readonly CompareSuite[]
  agents: readonly AgentName[]
  modelCases: readonly ModelCase[]
  agentCaseFiles: readonly CaseFile[]
  replays: readonly Replay[]
  isGuided: boolean
  without?: readonly GoalPartId[]
  cap?: number
  explicitCases?: readonly string[]
  explicitReplays?: readonly string[]
  isAA?: boolean
}

/**
 * Computes exact per-(suite, host) impact between `control` and `candidate`, covering `systemText`, `guidanceText`,
 * `servedTools`, Claude guided `close`, `agy` hook texts, `omp` notes, press prompts, catch-up templates, Status
 * retries, embedded Ledger, and directly changed case/replay definitions.
 */
export function detectCompareImpact(opts: DetectImpactOptions): ScopedBlock[] {
  const cap = opts.cap ?? SENTINEL_CAP
  const without = opts.without ?? []
  const changed = opts.isAA ? new Set<string>() : changedFilesSince(opts.root, opts.controlSha)
  const blocks: ScopedBlock[] = []

  if (opts.suites.includes('model')) {
    const prevCases = opts.isAA ? new Map<string, string>() : gitCasesByName(opts.root, opts.controlSha, 'evals/cases')
    const direct = opts.isAA
      ? []
      : opts.modelCases.filter(c => prevCases.get(c.name) !== JSON.stringify(c)).map(c => c.name)
    const domainChanged = [...MODEL_DOMAIN_FILES].some(f => changed.has(f))

    for (const agent of MODEL_AGENTS) {
      if (!opts.agents.includes(agent)) continue
      const allNames = opts.modelCases.map(c => c.name)
      const reasons: string[] = []
      const impacted = new Set<string>(opts.isAA ? allNames : direct)
      if (opts.isAA) {
        reasons.push('A/A smoke (HEAD vs HEAD)')
      } else {
        if (opts.control.modelSystem(agent) !== opts.candidate.modelSystem(agent)) {
          reasons.push('systemText changed')
          for (const n of allNames) impacted.add(n)
        }
        if (domainChanged) {
          reasons.push('model domain code changed')
          for (const n of allNames) impacted.add(n)
        }
        if (impacted.size < allNames.length) {
          let promptDiffs = 0
          for (const c of opts.modelCases) {
            if (impacted.has(c.name)) continue
            const a = opts.control.modelInputs(agent, c)
            const b = opts.candidate.modelInputs(agent, c)
            if (
              a.prompt !== b.prompt ||
              a.system !== b.system ||
              JSON.stringify(a.ledger) !== JSON.stringify(b.ledger)
            ) {
              impacted.add(c.name)
              promptDiffs++
            }
          }
          if (promptDiffs > 0) reasons.push(`${promptDiffs} prompt/input diff(s)`)
        }
        if (direct.length > 0) reasons.push(`${direct.length} case JSON edit(s)`)
      }
      blocks.push(
        selectCompareScope({
          suite: 'model',
          agent,
          allNames,
          impactedNames: [...impacted],
          directCaseEdits: direct,
          reasons,
          cap,
          explicitNames: opts.explicitCases,
        }),
      )
    }
  }

  if (opts.suites.includes('agent')) {
    const prevCases = opts.isAA
      ? new Map<string, string>()
      : gitCasesByName(opts.root, opts.controlSha, 'evals/agent-cases')
    const domainChanged = [...AGENT_DOMAIN_FILES].some(f => changed.has(f))

    for (const agent of AGENT_HOSTS) {
      if (!opts.agents.includes(agent)) continue
      const hostFiles = opts.agentCaseFiles.filter(c => c.agents?.includes(agent) ?? true)
      const allNames = hostFiles.map(c => c.name)
      const direct = opts.isAA
        ? []
        : hostFiles.filter(c => prevCases.get(c.name) !== JSON.stringify(c)).map(c => c.name)
      const reasons: string[] = []
      const impacted = new Set<string>(opts.isAA ? allNames : direct)
      if (opts.isAA) {
        reasons.push('A/A smoke (HEAD vs HEAD)')
      } else {
        const isClaudeGuided = agent === 'claude' && opts.isGuided
        if (opts.control.agentGuidance(agent) !== opts.candidate.agentGuidance(agent)) {
          reasons.push('guidanceText changed')
          for (const n of allNames) impacted.add(n)
        }
        if (agent === 'claude' && opts.control.agentClaudeGuidedClose() !== opts.candidate.agentClaudeGuidedClose()) {
          reasons.push('Claude guided close changed')
          for (const n of allNames) impacted.add(n)
        }
        if (agent === 'codex' && opts.control.agentCodexGuidance() !== opts.candidate.agentCodexGuidance()) {
          reasons.push('Codex guidance changed')
          for (const n of allNames) impacted.add(n)
        }
        if (agent === 'agy' && opts.control.agentAgyGuidance() !== opts.candidate.agentAgyGuidance()) {
          reasons.push('agy guidance changed')
          for (const n of allNames) impacted.add(n)
        }
        if (
          JSON.stringify(opts.control.agentServedTools(agent, null, isClaudeGuided)) !==
            JSON.stringify(opts.candidate.agentServedTools(agent, null, isClaudeGuided)) ||
          JSON.stringify(opts.control.agentServedTools(agent, '0.3.0', isClaudeGuided)) !==
            JSON.stringify(opts.candidate.agentServedTools(agent, '0.3.0', isClaudeGuided))
        ) {
          reasons.push('servedTools changed')
          for (const n of allNames) impacted.add(n)
        }
        if (domainChanged) {
          reasons.push('agent tool/press domain code changed')
          for (const n of allNames) impacted.add(n)
        }
        if (impacted.size < allNames.length) {
          let readDiffs = 0
          for (const cf of hostFiles) {
            if (impacted.has(cf.name)) continue
            const ctrlCase = opts.control.agentWithPrompt(cf)
            const candCase = opts.candidate.agentWithPrompt(cf)
            if (
              ctrlCase.prompt !== candCase.prompt ||
              JSON.stringify(opts.control.agentReadsFor(agent, ctrlCase, opts.isGuided)) !==
                JSON.stringify(opts.candidate.agentReadsFor(agent, candCase, opts.isGuided))
            ) {
              impacted.add(cf.name)
              readDiffs++
            }
          }
          if (readDiffs > 0) reasons.push(`${readDiffs} reads/notes/press diff(s)`)
        }
        if (direct.length > 0) reasons.push(`${direct.length} case JSON edit(s)`)
      }
      blocks.push(
        selectCompareScope({
          suite: 'agent',
          agent,
          allNames,
          impactedNames: [...impacted],
          directCaseEdits: direct,
          reasons,
          cap,
          explicitNames: opts.explicitCases,
        }),
      )
    }
  }

  if (opts.suites.includes('status')) {
    const direct = opts.isAA ? [] : directReplayEdits(opts.root, changed, opts.replays)
    const statusDomainChanged = [...STATUS_DOMAIN_FILES].some(f => changed.has(f))
    const embeddedLedgerFilesChanged = [...EMBEDDED_LEDGER_FILES].some(f => changed.has(f))

    for (const agent of MODEL_AGENTS) {
      if (!opts.agents.includes(agent)) continue
      const allNames = opts.replays.map(r => r.name)
      const reasons: string[] = []
      const impacted = new Set<string>(opts.isAA ? allNames : direct)
      if (opts.isAA) {
        reasons.push('A/A smoke (HEAD vs HEAD)')
      } else {
        if (opts.control.statusSystem(agent, without) !== opts.candidate.statusSystem(agent, without)) {
          reasons.push('STATUS_SYSTEM changed')
          for (const n of allNames) impacted.add(n)
        }
        if (statusDomainChanged) {
          reasons.push('status domain/retry code changed')
          for (const n of allNames) impacted.add(n)
        }
        const embeddedChanged =
          embeddedLedgerFilesChanged || opts.control.modelSystem(agent) !== opts.candidate.modelSystem(agent)
        if (embeddedChanged) {
          const ledgerReplays = opts.replays.filter(r => r.hasLedgerCalls)
          if (ledgerReplays.length > 0) {
            reasons.push(`embedded Ledger changed (${ledgerReplays.length} replay(s))`)
            for (const r of ledgerReplays) impacted.add(r.name)
          }
        }
        if (impacted.size < allNames.length) {
          let probeDiffs = 0
          for (const r of opts.replays) {
            if (impacted.has(r.name)) continue
            const a = opts.control.statusProbeTexts(agent, r, without)
            const b = opts.candidate.statusProbeTexts(agent, r, without)
            if (JSON.stringify(a) !== JSON.stringify(b)) {
              impacted.add(r.name)
              probeDiffs++
            }
          }
          if (probeDiffs > 0) reasons.push(`${probeDiffs} replay prompt diff(s)`)
        }
        if (direct.length > 0) reasons.push(`${direct.length} replay edit(s)`)
      }
      blocks.push(
        selectCompareScope({
          suite: 'status',
          agent,
          allNames,
          impactedNames: [...impacted],
          directCaseEdits: direct,
          reasons,
          cap,
          explicitNames: opts.explicitReplays,
        }),
      )
    }
  }

  return blocks
}
