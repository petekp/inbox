import { isChildRunning, isChildShown, isSubjectSeen } from '../core/domain/status-children'
import { IDLE_AFTER_MS, isOpen, OPEN_SUBJECTS, stems } from '../core/domain/status-limits'
import { askMarkOf, heldToneOf, IDLE_MARK, SUBJECT_MARKS, WAITS_ON_YOU_MARK } from '../core/view/help'
import type { StatusPage, StatusRow } from '../core/view/status-page'
import { CHILD_ROWS, namedList } from '../core/view/status-page-parts'
import type { Child, Item, Milestone, Session, SessionStatus, Subject } from '../types'
import { loneChildOf, rowFailures } from './status-page-rows'

function isNamedAlike(a: string, b: string): boolean {
  const [x, y] = [stems(a), stems(b)]
  const [short, long] = x.size <= y.size ? [x, y] : [y, x]
  return short.size > 0 && [...short].every(w => long.has(w))
}

/** The tone a milestone's mark draws with while no open ask gives it one. */
const MARK_TONES = new Map(
  [...Object.values(SUBJECT_MARKS), IDLE_MARK, WAITS_ON_YOU_MARK].map(({ mark, tone }) => [mark, tone]),
)

function isChildWorking(c: Child): boolean {
  return c.endedAt === null && c.delegateState !== 'blocked'
}

/** Oldest open question in `holds`, else oldest open task, matching `askSettingMark` independently. */
function expectedAskOf(holds: readonly Item[]): Item | null {
  if (holds.length === 0) return null
  const ordered = [...holds].sort((a, b) => (a.at ?? -Infinity) - (b.at ?? -Infinity))
  return ordered.find(i => i.kind === 'question') ?? ordered[0] ?? null
}

type DrawnSubject = {
  row: StatusRow & { kind: 'subject' }
  under: StatusRow[]
}

/**
 * Collects directly drawn subject rows and their immediate child/ask/more rows by walking `page` directly,
 * without reusing `status-folds.ts` as its own oracle.
 */
function collectDrawnSubjects(page: StatusPage): {
  drawn: Map<string, DrawnSubject>
  duplicates: string[]
  openFoldIds: Set<string>
} {
  const drawn = new Map<string, DrawnSubject>()
  const duplicates: string[] = []
  const openFoldIds = new Set<string>()

  const record = (row: StatusRow & { kind: 'subject' }, under: StatusRow[]) => {
    if (drawn.has(row.id)) duplicates.push(row.id)
    else drawn.set(row.id, { row, under })
  }

  const scanList = (rows: readonly StatusRow[]) => {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      if (!r) continue
      if (r.kind === 'fold' && /(?:^|-)open$/.test(r.id)) openFoldIds.add(r.id)
      if (r.kind === 'work-fold') scanList(r.rows)
      if (r.kind !== 'subject') continue
      const under: StatusRow[] = []
      for (let j = i + 1; j < rows.length; j++) {
        const next = rows[j]
        if (!next || next.depth <= r.depth) break
        if (next.depth === r.depth + 1) under.push(next)
      }
      record(r, under)
    }
  }

  for (const m of page.goal?.milestones ?? []) {
    if (m.subject) {
      const under: StatusRow[] = []
      let restStart = 0
      while (restStart < m.rows.length) {
        const r = m.rows[restStart]
        if (!r || !['ask', 'link', 'child', 'more'].includes(r.kind)) break
        under.push(r)
        restStart++
      }
      record(m.subject, under)
      scanList(m.rows.slice(restStart))
    } else {
      scanList(m.rows)
    }
  }
  scanList(page.rows)
  return { drawn, duplicates, openFoldIds }
}

function checkSubjectRow(
  s: Subject,
  entry: DrawnSubject,
  o: SessionStatus,
  items: readonly Item[],
  shownChildren: readonly Child[],
  isTurnRunning: boolean,
  now: number,
): string[] {
  const problems: string[] = []
  const { row, under } = entry
  const holds = isOpen(s) ? items.filter(i => o.askSubjects[i.id]?.includes(s.id)) : []
  const isHeld = holds.length > 0
  const expectedAsk = expectedAskOf(holds)
  const underChildren = shownChildren.filter(c => c.subjectId === s.id)
  const lone = loneChildOf(s, shownChildren)

  // 1. Ask row: oldest question before oldest task, matching tone & mark (also covers 1-to-many ask-holds-two).
  const askRows = under.filter((r): r is StatusRow & { kind: 'ask' } => r.kind === 'ask')
  if (expectedAsk) {
    if (row.ask?.id !== expectedAsk.id || row.ask.kind !== expectedAsk.kind)
      problems.push(`"${s.name}" should show ask ${expectedAsk.id} (${expectedAsk.kind}), got ${row.ask?.id ?? 'none'}`)
    if (askRows.length !== 1 || askRows[0]?.ask.id !== expectedAsk.id)
      problems.push(`"${s.name}" is missing rendered ask row for ${expectedAsk.id}`)
    else {
      const wantMark = askMarkOf(expectedAsk.kind)
      if (askRows[0].mark !== wantMark.mark || askRows[0].tone !== wantMark.tone)
        problems.push(`"${s.name}" ask row mark/tone mismatch for ${expectedAsk.id}`)
    }
    if (row.stall !== null) problems.push(`"${s.name}" shows stall "${row.stall.text}" while held by an open ask`)
    if (lone?.delegateState !== 'blocked') {
      const wantTone = heldToneOf(holds.map(i => i.kind))
      if (row.tone !== wantTone) problems.push(`"${s.name}" held tone is ${row.tone}, expected ${wantTone}`)
    }
  } else if (isOpen(s)) {
    if (row.ask !== null || askRows.length > 0) problems.push(`"${s.name}" shows an ask row with no holding ask`)
  }

  // 2. Idle mark & running state.
  if (isOpen(s)) {
    const expectedRunning = s.status === 'working' && !isHeld && (isTurnRunning || underChildren.some(isChildWorking))
    if (lone) {
      if (lone.delegateState === 'blocked' && row.mark !== WAITS_ON_YOU_MARK.mark)
        problems.push(`"${s.name}" carried by blocked child should draw ${WAITS_ON_YOU_MARK.mark}, got ${row.mark}`)
      else if (lone.delegateState === 'finished' && !isHeld && row.mark !== SUBJECT_MARKS.done.mark)
        problems.push(`"${s.name}" carried by finished child should draw ${SUBJECT_MARKS.done.mark}, got ${row.mark}`)
      else if (isChildWorking(lone) && !isHeld && (row.mark !== SUBJECT_MARKS.working.mark || !row.isRunning))
        problems.push(`"${s.name}" carried by working child should draw running ${SUBJECT_MARKS.working.mark}`)
    } else if (s.status === 'working') {
      const wantMark = expectedRunning ? SUBJECT_MARKS.working.mark : IDLE_MARK.mark
      if (row.mark !== wantMark || row.isRunning !== expectedRunning)
        problems.push(
          `"${s.name}" mark/running mismatch: got ${row.mark} (running=${row.isRunning}), expected ${wantMark} (running=${expectedRunning})`,
        )
    }
    const isWorkRunning = expectedRunning || underChildren.some(c => c.endedAt === null)
    const wantStall = !isHeld && !lone && !isWorkRunning && now - s.changedAt >= IDLE_AFTER_MS
    if (wantStall && row.stall === null) problems.push(`"${s.name}" is idle past threshold and shows no stall`)
    if (!wantStall && row.stall !== null) problems.push(`"${s.name}" shows unexpected stall "${row.stall.text}"`)
  }

  // 3. 3-child cap (`CHILD_ROWS`) + `more` row.
  const childRows = under.filter((r): r is StatusRow & { kind: 'child' } => r.kind === 'child')
  const moreRows = under.filter((r): r is StatusRow & { kind: 'more' } => r.kind === 'more')
  if (lone) {
    if (childRows.length > 0 || moreRows.length > 0)
      problems.push(`"${s.name}" carries its lone child and should draw no child/more rows`)
  } else {
    const wantChildren = Math.min(underChildren.length, CHILD_ROWS)
    if (childRows.length !== wantChildren)
      problems.push(`"${s.name}" draws ${childRows.length} child rows, expected ${wantChildren}`)
    if (underChildren.length > CHILD_ROWS) {
      const hidden = underChildren.length - CHILD_ROWS
      const wantPrefix = `+ ${hidden} more`
      if (moreRows.length !== 1 || !moreRows[0]?.text.startsWith(wantPrefix))
        problems.push(`"${s.name}" has ${underChildren.length} children and lacks "${wantPrefix}" row`)
    } else if (moreRows.length > 0) {
      problems.push(`"${s.name}" draws a more row with only ${underChildren.length} children`)
    }
  }
  return problems
}

function checkMilestones(
  o: SessionStatus,
  page: StatusPage,
  items: readonly Item[],
  shownChildren: readonly Child[],
  runningChildren: readonly Child[],
): string[] {
  const problems: string[] = []
  const g = o.goal
  if (!g || g.isAwaitingMilestones) return problems
  const look = o.lastLookAt
  const eligible = o.milestones.filter(m => m.status !== 'dropped' || (look !== null && m.changedAt > look))
  const rendered = page.goal?.milestones ?? []
  const line = page.goal?.milestonesLine ?? null
  const renderedIds = new Set(rendered.map(m => m.id))
  const openIds = new Set(eligible.filter(isOpen).map(m => m.id))
  const afterGoal = page.rows.flatMap(r => (r.kind === 'work-fold' ? r.rows : [r]))
  const idsAfterGoal = new Set(afterGoal.flatMap(r => (r.kind === 'subject' ? [r.id, r.standsFor] : [])))

  for (const m of eligible) {
    const isDrawn = isOpen(m) ? renderedIds.has(m.id) : line !== null || idsAfterGoal.has(m.id)
    if (!isDrawn) problems.push(`eligible milestone "${m.name}" is missing from rendered page`)
  }
  for (const m of rendered) {
    if (!openIds.has(m.id)) problems.push(`ineligible milestone "${m.name}" appeared on the goal's path`)
  }

  // Seen done milestones, and the line that names a met goal's milestones once the person has seen them all.
  const isSeenDone = (m: Milestone) => {
    const serving = o.subjects.filter(s => s.into === null && o.serves[s.id] === m.id)
    const isWorkSeen = serving.every(s => !isOpen(s) && isSubjectSeen(o, s))
    const hasShownChildren = shownChildren.some(c => serving.some(s => s.id === c.subjectId))
    return m.status === 'done' && look !== null && m.changedAt <= look && isWorkSeen && !hasShownChildren
  }
  const wantLine = g.metAt !== null && eligible.length > 0 && eligible.every(isSeenDone)
  if (wantLine) {
    const inClosingOrder = [...eligible].sort((a, b) => (a.closedAt ?? a.changedAt) - (b.closedAt ?? b.changedAt))
    const wantText = namedList(inClosingOrder.map(m => m.name))
    if (line !== wantText)
      problems.push(`met goal milestones line mismatch: got "${line ?? 'none'}", expected "${wantText}"`)
  } else if (line !== null) {
    problems.push(`met goal milestones drawn in one line ("${line}") before the person has seen them all done`)
  }

  // Per-milestone checks: subjectInPlaceOf, own asks, and held tones.
  const openMilestones = o.milestones.filter(isOpen)
  const openSubjects = o.subjects.filter(s => s.into === null && isOpen(s))
  const resolvedOwnersOf = (askId: string): string[] => {
    const links = o.askSubjects[askId] ?? []
    const targets = [...openSubjects, ...openMilestones]
    const direct = links.filter(id => targets.some(t => t.id === id))
    if (direct.length > 0) return direct
    const owner = openMilestones.find(m => links.some(id => o.serves[id] === m.id))
    return owner ? [owner.id] : []
  }

  for (const mRow of rendered) {
    const m = eligible.find(x => x.id === mRow.id)
    if (!m) continue
    const servingIds = new Set(Object.entries(o.serves).flatMap(([id, to]) => (to === m.id ? [id] : [])))
    const openServing = new Set(openSubjects.filter(s => servingIds.has(s.id)).map(s => s.id))
    const allHolds = items.filter(i => (o.askSubjects[i.id] ?? []).some(id => id === m.id || servingIds.has(id)))
    const ownHolds = allHolds.filter(i => {
      const owners = resolvedOwnersOf(i.id)
      return owners.includes(m.id) && !owners.some(id => openServing.has(id))
    })

    // Own ask row (when not drawn as subjectInPlaceOf).
    if (!mRow.subject) {
      const topAsks = mRow.rows.filter((r): r is StatusRow & { kind: 'ask' } => r.kind === 'ask' && r.depth === 1)
      const wantOwnAsk = expectedAskOf(ownHolds)
      if (wantOwnAsk) {
        if (topAsks.length !== 1 || topAsks[0]?.ask.id !== wantOwnAsk.id)
          problems.push(`milestone "${m.name}" should show own ask ${wantOwnAsk.id}`)
      } else if (topAsks.length > 0) {
        problems.push(`milestone "${m.name}" shows unexpected own ask row ${topAsks[0]?.ask.id}`)
      }
    }

    // subjectInPlaceOf consistency.
    const hasLoose = runningChildren.some(c => {
      const sub = o.subjects.find(s => s.id === c.subjectId)
      return sub !== undefined && sub.into === null && !isOpen(sub) && o.serves[sub.id] === m.id
    })
    const directAsk = items.some(i => o.askSubjects[i.id]?.includes(m.id))
    const alike =
      !hasLoose && !directAsk && ownHolds.length === 0
        ? openSubjects.filter(x => o.serves[x.id] === m.id && isNamedAlike(m.name, x.name))
        : []
    const expectedInPlace = alike.length === 1 ? (alike[0] ?? null) : null
    if (expectedInPlace && mRow.subject?.id !== expectedInPlace.id) {
      problems.push(`milestone "${m.name}" should draw subject "${expectedInPlace.name}" in its place`)
    }
    if (mRow.subject) {
      const sub = o.subjects.find(x => x.id === mRow.subject?.id && x.into === null)
      if (!sub || o.serves[sub.id] !== m.id)
        problems.push(`milestone "${m.name}" draws invalid subject ${mRow.subject.id} in its place`)
      if (mRow.text !== mRow.subject.text)
        problems.push(`milestone "${m.name}" in-place text disagrees with subject text`)
      const markTone = MARK_TONES.get(mRow.mark) ?? null
      const wantTone = allHolds.length > 0 ? heldToneOf(allHolds.map(i => i.kind)) : markTone
      if (mRow.tone !== wantTone)
        problems.push(`milestone "${m.name}" in-place tone is ${mRow.tone}, expected ${wantTone}`)
    }
  }
  return problems
}

/**
 * Exact `saved state -> rendered StatusPage` deterministic hold using independent fold/cap bounds.
 * Verifies eligible parents, `many-open-asks`, `ask-holds-two`, 3-child cap + `more`, `subjectInPlaceOf`,
 * idle marks, held tones, a met goal's milestones line, and each row's mark, name, text and milestone without calling `status-folds.ts`.
 */
export function renderedPageFailures(session: Session, page: StatusPage, now: number): string[] {
  const o = session.ledger.overview
  if (!o) return []
  const items = session.ledger.items
  const look = o.lastLookAt
  const shownChildren = o.children.filter(c => isChildShown(c, now, look))
  const runningChildren = shownChildren.filter(c => isChildRunning(c, now))
  const { drawn, duplicates, openFoldIds } = collectDrawnSubjects(page)
  const problems: string[] = duplicates.map(id => `subject ${id} is rendered more than once`)

  const subjects = o.subjects.filter(s => s.into === null)
  const milestones = page.goal?.milestones ?? []
  const openMilestoneIds = new Set(milestones.map(m => m.id))
  const laterMilestoneIds = new Set(milestones.filter(m => m.place === 'later').map(m => m.id))
  const isGoalOpen = o.goal !== null && o.goal.metAt === null
  const milestoneOf = (s: Subject): string | null => {
    const to = o.goal ? o.serves[s.id] : undefined
    return to !== undefined && openMilestoneIds.has(to) ? to : null
  }
  const isOutsideGoal = (s: Subject) => {
    const to = o.serves[s.id]
    const isServingFinished = o.milestones.some(m => m.id === to && !isOpen(m))
    const isUnneeded = to === 'none' || isServingFinished || openMilestoneIds.size > 0
    return isGoalOpen && milestoneOf(s) === null && isUnneeded
  }
  /** While a goal is open, its finished delegates draw in the fold of finished work, not under open work. */
  const childrenUnder = (s: Subject) => (isGoalOpen && isOpen(s) ? runningChildren : shownChildren)
  const isHeld = (s: Subject) => isOpen(s) && items.some(i => o.askSubjects[i.id]?.includes(s.id))
  const isNew = (s: Subject) => !isSubjectSeen(o, s)
  const hasShownChild = (s: Subject) => childrenUnder(s).some(c => c.subjectId === s.id)
  const canFold = (s: Subject) => !isHeld(s) && !isNew(s) && !hasShownChild(s)

  // Open work past `OPEN_SUBJECTS`, and seen work under Later, may fold. Work outside an open goal takes no place here.
  const neededOpenCount = subjects.filter(
    s => isOpen(s) && !isOutsideGoal(s) && !(laterMilestoneIds.has(milestoneOf(s) ?? '') && canFold(s)),
  ).length

  for (const s of subjects) {
    const entry = drawn.get(s.id)
    if (entry) {
      const isTurnRunning = session.presence.isTurnRunning
      problems.push(...checkSubjectRow(s, entry, o, items, childrenUnder(s), isTurnRunning, now))
      continue
    }
    if (!isOpen(s)) continue
    if (!canFold(s)) {
      problems.push(`open subject "${s.name}" is held/unseen/has children and has no rendered row`)
      continue
    }
    const mId = milestoneOf(s)
    if (isGoalOpen && mId === null) {
      problems.push(
        `open subject "${s.name}" is under no milestone, and neither has a row nor is in the open work's fold`,
      )
      continue
    }
    const canFoldHere = (mId !== null && laterMilestoneIds.has(mId)) || neededOpenCount > OPEN_SUBJECTS
    const expectedFoldId = mId !== null ? `${mId}-open` : 'open'
    if (!canFoldHere || !openFoldIds.has(expectedFoldId)) {
      problems.push(`open subject "${s.name}" has no rendered row and no valid open fold (${expectedFoldId})`)
    }
  }

  // Open fold rows must never fold a single row ("1 more").
  const allFoldRows = [...page.rows, ...(page.goal?.milestones ?? []).flatMap(m => m.rows)]
  for (const r of allFoldRows) {
    if (r.kind === 'fold' && /(?:^|-)open$/.test(r.id)) {
      const count = Number(r.text.match(/^(\d+) more$/)?.[1] ?? 0)
      if (count < 2) problems.push(`open fold ${r.id} folds fewer than 2 rows ("${r.text}")`)
    }
  }

  problems.push(
    ...checkMilestones(o, page, items, shownChildren, runningChildren),
    ...rowFailures(o, page, shownChildren, session.presence.isTurnRunning),
  )
  return problems
}
