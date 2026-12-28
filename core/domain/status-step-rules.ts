import { DECIDED_WORDS, STEP_NEXT_WORDS, TEXT_WORDS } from './status-limits'

/** The line that says what is left of an open milestone, which the page shows as a step. */
export const STEP_LINE = 'STEP: milestone id or name | who | the work to do | what happens next'

/** The lines for finished work the person does not have yet, and for a choice the agent made alone. */
export const DONE_LINES = `DONE: id or name | where it ended
DONE: id or name | where it ended | what must still happen, only when the exchange says the person does not have the work yet`
export const DECIDED_LINE = 'DECIDED: what was chosen | why'

/** The input blocks for these lines, as the system text describes them. */
export const STEP_INPUT = `- <steps>: the last STEP line of each open milestone, one per line: id | who | the work to do | what happens next, or id | ? when it has none or moved since`
export const NOT_IN_INPUT = `- <not-in>: finished work the person does not have yet, one per line: id | name | what must still happen
- <decided>: the choices you already wrote as DECIDED, one per line: what was chosen | why`

export const STEP_RULE = `While a goal is set, write STEP for each milestone marked ? in <steps>, each open one this answer adds, sets, writes WAS for or starts work on, and each one whose line no longer holds, even when nothing else changed. The work to do is a label of at most ${TEXT_WORDS} words that starts with a verb and names the work left: for "Agenda works", write "Correct the agenda view", not "Get the agenda working". Who is each one who still acts on this step, in order, joined by ", then ": "agent", or "person, then agent" when the person picks a logo and the agent then draws it. Never write "both". Name anyone else the step waits on as the session does, such as "translator". Write - when nothing says who. Give the person only what the plan or the agent leaves to them, such as an approval. What happens next is at most ${STEP_NEXT_WORDS} words: the part of this step still to do, named as the exchange names it, then who acts after it, as "Tablet alarms come next, then the agent packages 5.2". Never write only that the step gets finished, as "The agent finishes the agenda view". Write you for the person. When an item in <asks> holds the step up, name the person first and write only what follows the answer, as "person, then agent | Draw the logo | The agent draws the one you chose".`

export const DECIDED_RULE = `- Write DECIDED when the agent made a choice alone that the person would expect to be asked about, even when nothing else changed: it left out or put off a part they asked for, changed the plan, or gave them something other than they asked for. Say what was chosen in at most ${DECIDED_WORDS} words, then the reason the agent gave, as "Agenda view shows five days, not seven | Seven made the rows too tiny". When it gave no reason, leave the reason out. Never write it for a choice the person made, asked for or approved, one an item in <asks> asks about, one in <decided>, or how the agent does the work, such as a library, a file name or running tests.`

export const NOT_IN_RULE = `- Finished work can still be missing from what the person uses, as when it waits for a release or an update. When the exchange says so, end its DONE line with what must still happen, in at most ${TEXT_WORDS} words, as "DONE: s4 | alarm rings once | arrives with 5.2". Never guess it because work merged. Write it on the subject, or on the milestone when no subject covers the work. When the exchange shows that work in <not-in> reached the person, write DONE with its id and no last field. When something else must happen first now, write DONE with its id and the new one.`
