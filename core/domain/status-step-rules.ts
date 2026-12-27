import { DECIDED_WORDS, STEP_NEXT_WORDS, TEXT_WORDS } from './status-limits'

/** The line that says what is left of an open milestone, which the page shows as a step. */
export const STEP_LINE = 'STEP: milestone id or name | who | the work to do | what happens next'

/** The lines for finished work the person does not have yet, and for a choice the agent made alone. */
export const DONE_LINE = 'DONE: id or name | where it ended | what must still happen before the person has it'
export const DECIDED_LINE = 'DECIDED: what was chosen | why'

/** The input blocks for these lines, as the system text describes them. */
export const STEP_INPUT = `- <steps>: the last STEP line of each open milestone, one per line: id | who | the work to do | what happens next, or id | ? when it has none or moved since`
export const NOT_IN_INPUT = `- <not-in>: finished work the person does not have yet, one per line: id | name | what must still happen
- <decided>: the choices you already wrote as DECIDED, one per line: what was chosen | why`

export const STEP_RULE = `The page shows each open milestone as a step: who has it and what is left. While a goal is set, write STEP for each milestone marked ? in <steps>, each open one this answer adds or sets, and each one whose line no longer holds, even when nothing else changed. The work to do is a label of at most ${TEXT_WORDS} words that starts with a verb, as "Publish 5.2" for the milestone "5.2 published". It says what to do, never only that the outcome should come true, as "Get the agenda working" for "Agenda works". Who is agent, person, or both in the order they act, as "agent, then person". Name anyone else the step waits on as the session does, such as "reviewer". Write - when nothing says who. Give the person only what the plan or the agent leaves to them, such as an approval. What happens next is at most ${STEP_NEXT_WORDS} words: what is left of this step, then who acts after it, as "Week view is left, then you try it on your tablet". Write you for the person. This line may name the person's part in a later step, but it never repeats an item in <asks>.`

export const DECIDED_RULE = `- Write DECIDED when the agent made a choice alone that the person would expect to be asked about, even when nothing else changed: it left out or put off a part they asked for, changed the plan, or gave them something other than they asked for. Say what was chosen in at most ${DECIDED_WORDS} words, then the reason the agent gave, as "DECIDED: Agenda view shows one week, not two | Two weeks did not fit on a phone". When it gave no reason, leave the reason out. Never write it for a choice the person made, asked for or approved, one an item in <asks> asks about, one in <decided>, or how the agent does the work, such as a library, a file name or running tests. The other lines still say what the choice changed.`

export const NOT_IN_RULE = `- Finished work can still be missing from what the person uses, as when it waits for a release or an update. When the exchange says so, end its DONE line with what must still happen, in at most ${TEXT_WORDS} words, as "DONE: s4 | agenda built | comes with the next beta". Never guess it because work merged. Write it on the subject, or on the milestone when no subject covers the work. When the exchange shows that work in <not-in> reached the person, write DONE with its id and no last field. When something else must happen first now, write DONE with its id and the new one.`
