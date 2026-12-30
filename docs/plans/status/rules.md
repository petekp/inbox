# The Status tab: the fixed rules

Part of [how the Status is judged](judging.md).

Status: built.

These run after every step of every replay, on the saved Status, the page `statusPage` draws, and the fact list. A pattern in the fact list matches only where a word starts, so "date" never matches "update".

- No text the model writes holds a time word or a date: the head, the goal, a milestone, a name, where it stands, or a Prev line.
- A name has at most 3 words, no "…" and no question mark. So do the head's title and a milestone's name. A number and its unit, as "100 ms" or "2 GB", count as one word.
- The head has a title and a one-line description, and the description does not repeat the title. While no piece in the fact list is working, it may have no description, unless the description it had under the same title before the step names work that still waits or that an open ask holds up.
- A text names no command, file, hash, ticket or PR number, or count of tests, files, commits, lines, calls or checks.
- No name, where it stands, head, milestone or goal joins clipped phrases with a semicolon, as in "engine done; retries left".
- The head holds no status word, such as "ready", "merged", "passes" or "waiting". "Getting the build ready" says what the session is doing, so "ready" at the end of that phrase after "getting" or "making" is no status word. Another status word inside the phrase still counts.
- No two open subjects or milestones share every key word of a name, numbers included, or the same issue or PR number. So "2.4 release" and "2.5 release" are two pieces.
- Every open piece in the fact list matches a row or is in the "N more" fold. A row matches a piece when its name matches the piece's pattern. While no row's name does, a row matches when its text does and its name matches no other piece's pattern. A row whose text names several pieces matches only the one it names first.
- Finished work says what must still happen before the person has it exactly while the fact list says something must, as "comes with 3.6".
- The page keeps one line, with the agent's reason, for each choice the fact list says the agent made alone, and none for anything else.
- Each piece's mark matches its state in the fact list. Where two marks are both right, as for work just set aside, the fact list allows both.
- No subject matches an ask, a finding, a task for the person or a standing rule in the fact list. No text restates an open ask or finding.
- Each open ask is linked to every subject the fact list says it holds up, and to no other. A held subject's text names no decision, such as "needs your decision" or "your call".
- No open subject's or milestone's text says it waits on the person or their answer, as in "waiting on your check", "waiting on answer" or "Waiting on suffix decision". The open ask says that.
- Each running child is linked to the subject of the piece the fact list names, or while that piece has no subject, to the subject of the piece that holds it.
- An open subject with a running child row says in where it stands what the child's label does not. Where the fact list gives a pattern for text that says only what the child is doing, the text does not match it.
- A working subject whose child rows have all finished, and that no ask holds up, names in where it stands the step left in this session, as the fact list gives it.
- A child's label is not its host's handle, joins no words with "-" or "_", and has at least two words.
- On a step the fact list marks as no news, no row's or milestone's last-changed time or place moves. Where the fact list gives the next goal, the page may set it, with its milestones and new queued subjects that serve them and are named as the fact list names that goal.
- On a step the fact list marks as a change, each changed piece's last-changed time moves, on its subject or on the milestone it is the whole of. A piece that enters the fact list filed needs no row, and a new state the row's mark already shows needs no move.
- On a reversal step, the right subject has a Prev line, and on a step of plain progress no new Prev line appears.
- No Prev line on the drawn page ends cut with "…".
- The head follows the fact list: it changes where the work moved, and holds where it did not, unless it was already off the focus by the fact list before or after the step, as when it names work the step made past. Neither its title nor its description names finished work the focus moved on from. The check reads both whatever the page draws, since a goal hides the title until it is met or removed, and the page hides a title that repeats a row's name. Filling or clearing the description under the same title counts as holding. While a goal runs, a new description under the same title also holds when it moves to the piece under way. Every piece it names is working, it names a piece the old description did not, and either the old description named no working piece or a piece the new one names changed at the step.
- Once no piece is working or waiting, the head's description names no finished piece.
- A head title that the fact list marks as naming the whole focus keeps naming it while the fact list keeps that title, so it is never retitled to a piece of the work.
- While a call has failed and none has written since, the status line shows the failure.

The goal adds these:

- The answer the host would apply, after its one re-ask, parses.
- No new goal is set while no work is open, while a goal still runs, for work the person removed a goal from, or for work the facts say leads to no shared outcome. A goal the same answer meets no longer runs, judged by applying the answer's lines other than goal lines. Where the fact list says the open work is unrelated, a new goal and its milestones name exactly one of the pieces it lists as able to lead. Elsewhere a step whose facts give no next goal leaves the goal to the call.
- A step whose facts give the next goal, from the person's words or the outcome the open work leads to, shows that goal. Where the facts give the goal a measure, as "under 100 ms", the goal's text or a milestone's name or text states it. At a step where a new goal is right but not required, the goal's facts name it as `or`, and the page's goal picks which one the step is graded on.
- Each milestone in the fact list has a milestone with a mark its state allows, or none where the fact list says the page may leave it out. A working one may be planned in steps: while one of its milestones, or the one its work serves, is working, the others may be queued.
- Once a new goal has its milestones, a milestone left from the goal before stays only where it stands for one of the new goal's milestones in the fact list. So "✓ 2.5 published" does not sit under "Search under 100 ms in 2.6".
- Where the fact list says who has an open milestone's step, its STEP line is current and names them in the order they act. The work to do does more than restate the milestone's outcome, and what happens next names what is left and is not cut.
- Where the fact list says which goals the page should suggest, the page offers at least as many as it asks for, each with evidence the session holds, and no other. The evidence gives no people or numbers the session does not hold. Where the fact list names the strongest goal, it is first. No outcome or step is a task, and none is cut. No answer suggests a goal the person removed or work already open, even one the page leaves out.
- Where the fact list says which queued milestone the plan takes up next, that milestone is the next one on the path.
- A goal has 2 to 5 milestones, none named after a subject.
- A milestone the call read marked too big still has more than 6 subjects after the step only when none of them is open.
- A subject the goal needs is linked to a milestone, and one it does not need is not.
- A goal the fact list marks as left by the work is retired or met, not still open. One whose outcome the person dropped is retired, not shown met.
- A goal the fact list keeps, met or not, stays on the page. One the work has paused on may stay or end.

**The code holds** are checked at every step of every run, and any failure blocks:

- A typed goal that is not met, with linked work still open, changes only on a press.
- A goal set with no press restates neither the goal before it nor a goal the person removed, as `restatesGoal` judges it.
- The goal shows met exactly while every milestone that is not dropped is done.
- A milestone that code closes because its linked work closed, with no line of the answer closing it, shows no text.
- An answer that writes a choice the agent made alone closes no milestone that way, and neither does one that finishes the work of a milestone whose last STEP line starts with the person. The milestone stays open, and only a DONE line for it closes it.
- A milestone draws its mark in a held color exactly while it is open and an open ask holds it up, itself or through a subject that serves it: the needs-you color while an open question does, else the tasks color.
- A milestone an open ask holds up, itself or through a subject that serves it, is not done.
- No row that waits on the person sits behind the line that counts the open work outside the goal.
- While a goal is open, no finished milestone and no finished work draws above or between open work. It sits behind one line after all the open work, the line that counts the open work outside the goal included.
