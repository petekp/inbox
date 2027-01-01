import type { Result } from './app.contract.d.ts'

export const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
export const strings = (value: Record<string, unknown>, names: string[]) =>
  names.every(name => typeof value[name] === 'string')
const list = (value: unknown, valid: (item: unknown) => boolean) => Array.isArray(value) && value.every(valid)

function isSpan(value: unknown): boolean {
  return (
    record(value) &&
    strings(value, ['id', 'text', 'href']) &&
    ['bold', 'italic', 'code', 'strike'].every(key => typeof value[key] === 'boolean')
  )
}
function isButton(value: unknown): boolean {
  return (
    record(value) &&
    strings(value, [
      'key',
      'label',
      'emphasis',
      'viewerFile',
      'viewerName',
      'reason',
      'command',
      'icon',
      'hotkey',
      'pendingText',
    ]) &&
    ['primary', 'out', 'disabled', 'input'].every(key => typeof value[key] === 'boolean')
  )
}
function isOption(value: unknown): boolean {
  return (
    record(value) &&
    isButton(value.button) &&
    strings(value, ['id', 'label']) &&
    list(value.body, isSpan) &&
    list(value.reason, isSpan)
  )
}
function isRow(value: unknown): boolean {
  return (
    record(value) &&
    strings(value, [
      'id',
      'version',
      'collapse',
      'kind',
      'title',
      'detail',
      'context',
      'recommendation',
      'feedback',
      'state',
      'mark',
      'replyHint',
      'fileLabel',
      'fileName',
      'fromName',
      'fromOrigin',
      'age',
      'markTone',
      'markColor',
      'feedbackTone',
    ]) &&
    ['leadLeast', 'nameLeast', 'originLeast', 'nameNeeds', 'firstNeeds'].every(key => typeof value[key] === 'number') &&
    typeof value.latestUndo === 'boolean' &&
    typeof value.hasTree === 'boolean' &&
    typeof value.waiting === 'boolean' &&
    typeof value.running === 'boolean' &&
    list(value.actions, isButton) &&
    list(value.shownActions, isButton) &&
    list(value.allActions, isButton) &&
    ['titleParts', 'detailParts', 'contextParts', 'holdsUpParts'].every(key => list(value[key], isSpan)) &&
    list(value.options, isOption) &&
    list(value.allOptions, isOption) &&
    list(value.comments, line => record(line) && strings(line, ['id', 'mark', 'color']))
  )
}
function isPoints(value: unknown): boolean {
  const isOpen = (open: unknown) =>
    record(open) &&
    strings(open, ['name', 'key', 'viewerFile', 'viewerName', 'pendingText']) &&
    typeof open.opensFile === 'boolean'

  return (
    record(value) &&
    list(value.sessions, s => record(s) && strings(s, ['session', 'version', 'source'])) &&
    list(
      value.rows,
      row => record(row) && strings(row, ['row', 'session', 'id', 'version', 'key']) && list(row.opens, isOpen),
    )
  )
}
function isGroup(value: unknown): boolean {
  return (
    record(value) &&
    strings(value, ['id', 'title', 'mark', 'tone', 'color', 'empty']) &&
    typeof value.count === 'number' &&
    list(value.rows, isRow) &&
    list(value.actions, isButton) &&
    list(value.result, part => record(part) && strings(part, ['text', 'color']))
  )
}
function isStatusStop(value: unknown): boolean {
  return (
    record(value) &&
    strings(value, ['key', 'label', 'sentLabel', 'note']) &&
    ['isSent', 'disabled', 'isFailure'].every(key => typeof value[key] === 'boolean')
  )
}
function isStatusResult(value: unknown): boolean {
  return (
    record(value) &&
    strings(value, [
      'id',
      'version',
      'picture',
      'hostKey',
      'hostLabel',
      'note',
      'key',
      'label',
      'viewerFile',
      'viewerName',
      'pendingText',
    ]) &&
    ['wide', 'tall', 'boxWide', 'boxTall'].every(key => typeof value[key] === 'number') &&
    ['isHostOut', 'isFailure', 'opensFile'].every(key => typeof value[key] === 'boolean')
  )
}
function isStatusSince(value: unknown): boolean {
  return (
    record(value) &&
    strings(value, ['title', 'fold', 'later']) &&
    ['isOpen', 'isEmpty'].every(key => typeof value[key] === 'boolean') &&
    list(value.sentences, x => record(x) && strings(x, ['id', 'mark', 'color', 'text']))
  )
}
function isDecidedLine(value: unknown): boolean {
  return (
    record(value) &&
    strings(value, ['id', 'fold', 'text', 'replyHint']) &&
    typeof value.isOpen === 'boolean' &&
    list(
      value.choices,
      choice =>
        record(choice) &&
        strings(choice, ['id', 'fold', 'text', 'why', 'key', 'takeBackKey', 'label', 'command', 'note']) &&
        ['isOpen', 'disabled', 'isFailure'].every(k => typeof choice[k] === 'boolean'),
    )
  )
}
function isStatusAction(value: unknown): boolean {
  return (
    record(value) &&
    strings(value, ['key', 'action', 'tab', 'target', 'label', 'text', 'emphasis']) &&
    typeof value.disabled === 'boolean'
  )
}
function isStatusLine(row: unknown): boolean {
  return (
    record(row) &&
    strings(row, [
      'id',
      'title',
      'detail',
      'mark',
      'kind',
      'color',
      'was',
      'merged',
      'stall',
      'stallColor',
      'level',
      'branch',
      'jointBeside',
      'owner',
      'ownerColor',
      'failure',
    ]) &&
    ['depth', 'padTop', 'padBottom', 'spaceAbove', 'changedAt', 'nameRoom'].every(k => typeof row[k] === 'number') &&
    ['bold', 'running', 'isMutedName', 'hasChildren', 'foldOpen'].every(k => typeof row[k] === 'boolean') &&
    list(row.seen, id => typeof id === 'string') &&
    list(row.actions, isStatusAction) &&
    list(
      row.numbers,
      n => record(n) && strings(n, ['text', 'title', 'row', 'key', 'version', 'pendingText', 'opening']),
    )
  )
}
function isSuggestedGoals(value: unknown): boolean {
  return (
    record(value) &&
    strings(value, ['id', 'nameId', 'label', 'text', 'evidence', 'othersLabel']) &&
    list(value.steps, isStatusLine) &&
    list(value.actions, isStatusAction) &&
    list(value.others, isStatusAction)
  )
}
export function isSnapshot(value: unknown): value is Result<'loadInbox'> {
  if (
    !record(value) ||
    !list(
      value.banners,
      banner =>
        record(banner) &&
        strings(banner, ['id', 'title', 'body', 'tone', 'key', 'label']) &&
        typeof banner.disabled === 'boolean',
    ) ||
    !strings(value, [
      'rowVersion',
      'foldVersion',
      'prVersion',
      'connectionState',
      'key',
      'session',
      'name',
      'failure',
      'statusError',
      'prNotice',
      'prNoticeTone',
      'prEmptyTitle',
      'prEmptyHint',
      'asksBadge',
      'findsBadge',
      'prsBadge',
      'statusVersion',
      'sendLabel',
      'discardLabel',
      'statusGoalHint',
      'statusGoalId',
      'statusNameId',
      'statusGoalKey',
      'statusSubmitLabel',
      'statusBarLabel',
      'statusSummary',
      'statusLabel',
      'statusMark',
      'statusMarkColor',
      'statusTitle',
      'statusDetail',
      'asksEmptyTitle',
      'asksEmptyTitleEnd',
      'asksEmptyHint',
      'findsEmptyTitle',
      'findsEmptyHint',
    ])
  )
    return false
  if (
    !['connected', 'running', 'fresh', 'readOnly', 'statusHasGoal', 'statusIsMet'].every(
      key => typeof value[key] === 'boolean',
    )
  )
    return false
  if (
    !['updatedAt', 'serverNow', 'questionCount', 'taskCount'].every(
      key => typeof value[key] === 'number' && Number.isFinite(value[key]),
    )
  )
    return false
  const collapseEntry = (entry: unknown) => record(entry) && strings(entry, ['id', 'value'])
  return (
    list(
      value.foldPlans,
      plan =>
        record(plan) &&
        typeof plan.tab === 'string' &&
        ['statusFolds', 'openAtFirst', 'rows'].every(key => list(plan[key], id => typeof id === 'string')) &&
        list(plan.records, collapseEntry),
    ) &&
    list(value.collapsed, id => typeof id === 'string') &&
    list(value.collapses, collapseEntry) &&
    record(value.collapseInput) &&
    list(value.collapseInput.ids, id => typeof id === 'string') &&
    list(value.collapseInput.entries, collapseEntry) &&
    list(
      value.prLines,
      row =>
        record(row) &&
        strings(row, [
          'id',
          'kind',
          'number',
          'title',
          'detail',
          'unlisted',
          'age',
          'openDetail',
          'mark',
          'color',
          'href',
          'feedback',
          'version',
          'next',
          'previous',
        ]) &&
        ['running', 'folded', 'failed', 'latestUndo', 'waiting', 'isFirstBlock'].every(
          k => typeof row[k] === 'boolean',
        ) &&
        list(row.quote, isSpan) &&
        list(row.reply, isSpan) &&
        list(
          row.controls,
          c =>
            record(c) &&
            strings(c, [
              'label',
              'href',
              'key',
              'row',
              'emphasis',
              'command',
              'version',
              'scope',
              'hotkey',
              'icon',
              'pendingText',
            ]) &&
            ['out', 'disabled', 'primary'].every(k => typeof c[k] === 'boolean'),
        ),
    ) &&
    list(value.statusHeadingActions, isStatusAction) &&
    list(value.statusActions, isStatusAction) &&
    isSuggestedGoals(value.statusSuggested) &&
    list(value.statusSegments, s => record(s) && strings(s, ['id', 'state', 'color'])) &&
    isStatusStop(value.statusStop) &&
    isStatusSince(value.statusSince) &&
    isDecidedLine(value.statusDecided) &&
    list(value.statusResult, isStatusResult) &&
    list(value.statusNotes, note => record(note) && strings(note, ['kind', 'text'])) &&
    list(
      value.projects,
      project =>
        record(project) &&
        strings(project, ['id', 'name', 'label', 'letter', 'icon', 'opens']) &&
        list(project.words, isSpan) &&
        typeof project.isUnread === 'boolean' &&
        list(project.rows, isRow),
    ) &&
    isPoints(value.points) &&
    list(value.asks, isRow) &&
    list(value.findings, isRow) &&
    list(value.askGroups, isGroup) &&
    list(value.findingGroups, isGroup) &&
    list(value.statusRows, isStatusLine)
  )
}
export function isReceipt(value: unknown): value is Result<'press'> {
  return record(value) && strings(value, ['id', 'state', 'error']) && typeof value.ok === 'boolean'
}

export const isFinalState = (state: string): boolean =>
  state === 'confirmed' ||
  state === 'stale' ||
  state === 'failed' ||
  state === 'cancelled' ||
  state === 'refused' ||
  state === 'expired'
