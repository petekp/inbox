// Takes activity lines out of the running turn, such as a shell call's line once its patch has a line of its own.

import type { SessionState } from './state'

/** The session with the lines of `lines` taken out of the running turn's activity. */
export const withoutActivity = (s: SessionState, lines: string[]): SessionState => {
  const activity = s.turn.activity.filter(line => !lines.includes(line))

  return activity.length === s.turn.activity.length ? s : { ...s, turn: { ...s.turn, activity } }
}

/** Codex runs a shell call of `apply_patch` or `applypatch` with a patch as an `apply_patch` call of its own. */
export const NAMES_PATCH = /apply_?patch/

/** The session with the line of the shell call `callId` taken out of the turn's activity. */
export const withoutShellLine = (s: SessionState, callId: string | undefined): SessionState => {
  const line = callId === undefined ? undefined : s.shellLines[callId]
  if (callId === undefined || line === undefined) return s
  const { [callId]: _, ...shellLines } = s.shellLines

  return { ...withoutActivity(s, [line]), shellLines }
}
