import type { Result } from '../app.contract'
import { VIEW_SCHEMA } from '../wire-schema'

type Inbox = Result<'loadInbox'>

export function schemaMismatch(
  schema: number | null,
  isWeb = false,
): { code: 'client-older' | 'helper-older'; error: string; supportedSchema: number } | null {
  if (schema === null || schema === 1 || schema === VIEW_SCHEMA) return null
  if (schema < VIEW_SCHEMA)
    return {
      code: 'client-older',
      error: isWeb
        ? 'This Inbox page is older than the helper on your Mac. Reload this page. If that does not help, rebuild the web app on your Mac.'
        : 'This Inbox app is older than the helper on your Mac. Update the app to reconnect.',
      supportedSchema: VIEW_SCHEMA,
    }
  return {
    code: 'helper-older',
    error: 'The Inbox helper on your Mac is older than this app. Update the helper to reconnect.',
    supportedSchema: VIEW_SCHEMA,
  }
}

export function clientSnapshot(view: Inbox, schema: number | null) {
  if (schema === VIEW_SCHEMA) return view
  const row = ({
    id,
    kind,
    title,
    detail,
    context,
    recommendation,
    feedback,
    state,
    mark,
    actions,
  }: Inbox['asks'][number]) => ({
    id,
    kind,
    title,
    detail,
    context,
    recommendation,
    feedback,
    state,
    mark,
    actions: actions.map(({ key, label, primary, disabled, input, reason }) => ({
      key,
      label,
      primary,
      disabled,
      input,
      reason,
    })),
  })
  const {
    connectionState,
    key,
    readOnly,
    session,
    name,
    connected,
    updatedAt,
    serverNow,
    running,
    failure,
    fresh,
    statusError,
    statusTitle,
    statusDetail,
    questionCount,
    taskCount,
  } = view
  return {
    connectionState,
    key,
    readOnly,
    session,
    name,
    connected,
    updatedAt,
    serverNow,
    running,
    failure,
    fresh,
    statusError,
    asks: view.asks.map(row),
    findings: view.findings.map(row),
    statusTitle,
    statusDetail,
    statusRows: view.statusRows.map(({ id, title, detail, depth, mark }) => ({ id, title, detail, depth, mark })),
    questionCount,
    taskCount,
  }
}
