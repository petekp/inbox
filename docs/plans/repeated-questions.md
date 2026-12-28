# The question history and its search

Status: built. The `record` answer lists what the search finds to the agent, as [repeated-questions-record.md](repeated-questions-record.md) says. No row draws an earlier answer.

The search finds the answers the person gave before to questions like a new one. It needs no model call. It is a keyword search (BM25) over local files.

## Why

A measurement of one person's sessions, from 11-07 to 11-16 01:03 UTC, found that 8% to 17% of 2,076 inbox questions repeated one the person had already answered. The figure depends on the labeller. The first labeller found 163 repeats, 7.9% (6.4% to 9.4%). A second labeller's calls give 16.9% (11.4% to 24.4%). A full search of 60 random questions found 12.

BM25 over earlier questions and answers ranked the earlier answer first for 82 of the first labeller's 163 repeats, and in its top three for 117. 110 of the 163 matched an answer from another session, and 71 of those 110 matched one more than a day old. 104 were "covered" repeats, where an earlier answer set a rule for a different case, such as "decide the order yourself".

The measurement's limits apply here:

- It left out chat questions, dialogs and Codex sessions. Their effect on the rate is unknown.
- It left out answers typed in chat and backlog decisions. That lowers the rate.
- The labellers agree only weakly, mostly on covered repeats: a kappa of 0.28, weighted to the population.
- Keyword search ran over answers back to early October. A new history holds less, so it matches less at first.

Intervals resample sessions. The measurement and its scripts stay outside this repo, because they hold the person's questions.

## The floor

In the measurement, every question had some earlier answer, and about 2 in 3 related to nothing. A floor on the top match's BM25 score keeps the matches that are more likely to help:

| Floor | Questions with a match | Repeats with their earlier answer on top | Matches with a related answer |
| --- | --- | --- | --- |
| None | 2,076, all | 82 | 34% |
| 15 | 1,225, 59% | 73 | 44% |
| 18 | 777, 37% | 67 | 52% |
| 20 | 511, 25% | 52 | 57% |
| 25 | 207, 10% | 23 | 67% |

A related answer is a repeat, a follow-up or a changed question, as labelled. A follow-up builds on an earlier answer. A changed question asks again because the earlier answer put it off or the situation moved. For those, the earlier answer is useful context even when it does not settle the question. The related share counts a labelled match anywhere in the candidates, not only the top one, so it is an upper bound.

A raw floor assumes a full history, since raw BM25 scores grow with it. So the floor is relative: the top match's score divided by the best score the query could reach. That best score adds, for each of the query's terms the history holds, the term's weight times K1 + 1, which is what a match on that term alone can add. The floor is `RELATIVE_FLOOR` in `core/domain/earlier-answers.ts`.

A match counts only when its shared terms that hold a letter reach the floor on their own. Otherwise one common word, such as "merge", plus a rare number, such as a PR number against a version, could clear it. A shared number still adds to the score of a match that counts. "Close #812 and #815?" asked again as "#812 and #815: ok?" does not match.

With this rule the floor is 0.21, set on a replay of 2,441 answered questions from one history, 11-16 to 12-08. From week 2 on, 19.4% of questions have a match, against 18.6% for the old rule at 0.22.

Terms the history does not hold add nothing to the best score. So a question that shares one word with one earlier answer can reach the floor with that word alone. Counting each such term at the highest weight instead gives about the same repeats at the same share of questions, but that share moves more as the history grows.

## Where it runs

Each host calls `historyStep` in `core/runtime/history-store.ts` for every session it is about to save. When the change closed or reopened a question, or let an answer's message reach the agent, the step returns a function that writes the session's history file. The host calls it once the session is saved. A change that does none of these makes no file call, and a failure never stops a save. `recordMatches` in the same module runs the search for a `record` call.

| Host | Runs the step in | Reads and writes the history with |
| --- | --- | --- |
| The mod, for the terminal and desktop looks | `changeSession` in `hooks/mod/mod-session-write.ts` and `changeSaved` in `hooks/mod/mod-saves.ts`, through `historyRecord` in `hooks/mod/mod-history.ts` | `$.fs.list`, `$.fs.read` and `$.fs.write` |
| Codex and Antigravity | `updateState` in `node-host/session-state.ts`, under the session lock | `node:fs`, from `node-host/question-history.ts` |
| omp | `updateState` in `omp/src/state.ts` | `node:fs`, from `node-host/question-history.ts` |

An entry point turns the history on for the hosts that use `node:fs`. The mod finds the folder from `$.env` when it first saves. So tests, which build the state modules without an entry point or a `HOME`, neither read nor write a history.

## What it searches

### The question history

No session store reaches far enough. Each session keeps its 12 newest closed items (`MAX_CLOSED` in `core/domain/ledger-close.ts`). Each host keeps its 40 newest sessions (`KEPT_SESSIONS` in `core/domain/ledger.ts`). The three hosts keep their stores in three places, and the mod's store is the engine's own file.

So all hosts share one folder, `$XDG_STATE_HOME/inbox/questions/`, defaulting to `~/.local/state/inbox/questions/`. It holds one file per session, named by host and session id. Only that session's host writes it, so the files need no lock. The mod can write whole files but not append, and one file per session needs neither.

Each file holds a version number, the session's repository name, the time the host first wrote it, the time it was saved, and its questions. The repository name comes from the session folder's Git common directory, so worktrees of one repository share a name. For each question the file keeps the ask, the options, the time it was asked, and the answer and its time.

Only answers the person gave count as earlier answers. Today's closes do not mark that cleanly:

- An answer press closes the item with `how: 'answered'`.
- A typed reply leaves the item open. The inbox model closes it later with `how: 'update'`, and its outcome holds the answer. An update close can also mean the question no longer applies.
- An agent's `close` with an answer is also stored as `answered`. The guidance tells agents to pass the person's answer, but a coordinator may pass its own decision.

So the history keeps answered and update closes, and stores each one's `how`, with a mark when the close followed a typed reply. The ledger prompt has the inbox model write a close that is not an answer as "done: …" or "no longer applies: …", so update closes in those forms are left out, as the measurement's extract left them out. So are the other overtaken forms `core/domain/ledger-close.ts` knows, "replaced", "superseded" and "moot", and "fix sent for …", which closes a question when the person presses Fix on the finding it asked about. Done, dismissed, expired and agent closes with a reason are left out too. The measurement did not record `how`, so how much this set differs from the measured answers is unknown.

A shared function, `questionHistory(previous, session)`, merges the ledger's closed questions into the session's file. Each host calls it whenever a save changes the ledger's closed list, and drops an answer whose question was reopened. Codex writes session state from both its MCP server and its update process, so it writes the history under the same session lock. On its first step in a process, a host that has no files in the folder yet seeds it from the sessions it already keeps, so the history starts with up to 12 answers from each of 40 sessions.

The history keeps answers for 180 days. 15 of the 163 repeats matched an answer more than 14 days old, so older answers still matter. Nothing measured beyond 5.7 weeks. A file of an older version is read through an upgrade function, as session state is today.

### Privacy

The repo is public. The history lives only under the person's home folder, as each host's store does. Tests use invented questions. No real question, answer or path goes into code, fixtures or docs.

The owner decided on 11-16 that earlier answers may cross sessions, projects and hosts. Every repository catches 117 of the 163 repeats in the top three, and one project folder catches 76.

### The search

The search is BM25 over each earlier question's ask and answer. The query is the new question's ask and options. Each earlier answer counts once.

`restates`, `matchOpen` and `repeatsSettled` in `core/domain/ask-match.ts` merge or refuse a repeat within a session before the search runs.

## Cost

| Item | Cost |
| --- | --- |
| Model calls in use | None. |
| Search | Measured on the measurement's pool of 8,791 answers: 11 ms to read, 25 ms to index, about 1 ms per search. |
| Reading files | Measured on 10,000 small files: 12 ms to list them, 100 ms to read them all. Each host caches the index and rereads only files that changed. |
| Storage | About 2 MB for 5.7 weeks of answers, about 1,580 a week. 180 days is about 9 MB. |

The file timings come from Bun on one Mac, with the files in memory. The mod's `$.fs` was not timed. If reading grows too slow, files of sessions idle for a week can merge into one file per month, under a lock.
