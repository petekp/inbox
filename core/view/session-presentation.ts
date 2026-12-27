import type { Session } from '../../types'
import { emptySession } from './session-files'

type Presented = Omit<Session, 'remoteCommands' | 'remoteCommandFloor' | 'commandWrite' | 'lastAnswers' | 'typed'>

const SESSION_FIELDS = Object.keys(emptySession()).filter(
  field => field !== 'remoteCommandFloor' && field !== 'commandWrite' && field !== 'lastAnswers' && field !== 'typed',
)

export function presentedSession(session: Session): Presented {
  return Object.fromEntries(SESSION_FIELDS.map(field => [field, session[field as keyof Session]])) as Presented
}
