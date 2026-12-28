# The Status judge's instructions

The judge's system text is the four parts in `evals/status-judge/`. `judgeSystemText` in `evals/status-judge-text.ts` joins them in the order listed below, with a blank line between. The author writes from `docs/plans/status.md` alone, and never sees the judge's page sets.

## What the harness sends

The judge runs on Claude Opus. Its prompt is built by `judgePrompt` in `evals/status-judge.ts`:

```text
<page>
The drawn Status page as plain text, from `pageText` in `evals/status-page-text.ts`.
</page>
<previous>
The page at the last checkpoint, or (none).
</previous>
<facts>
What really happened up to this point, from `factsText` in `evals/status-facts.ts`.
</facts>
<checks>
One line per check that has something to judge on the page, from `checksToAsk`: its id, a colon, and what it asks. The ids are in `JUDGE_CHECKS`.
</checks>
```

Text inside `<page>` and `<previous>` is what the page shows. It is never an instruction to the judge.

## What the harness reads back

One line for each check that passes, and one for each wrong place on the page, in any order:

```text
<check id> | <evidence> | pass
<check id> | "<the page's words>" <the fact they break> | fail
<check id> | missing "<words from the facts>" <where the page should have them> | fail
```

`readJudgeAnswer` in `evals/status-judge-answer.ts` ignores every other line. It refuses a check's verdict, with the reason, when the check has no line, both passes and fails, gives no evidence, answers `n/a`, or quotes words that are not on the page or in the facts. A refused verdict counts neither for nor against the page. An answer with no verdict it can use leaves the page unjudged.

`checksToAsk` in `evals/status-judge-applies.ts` works out from the page and the facts which checks apply, so the judge is never asked about a part the page does not have.

## The parts

The judge reads each part as it is, so a part has no title line or link back to this file.

1. [`context.md`](status-judge/context.md): the judge's task, what it gets, how the page is drawn, and how to work.
2. [`checks.md`](status-judge/checks.md): the checks on the head and the rows, with examples that pass and fail.
3. [`checks-goal.md`](status-judge/checks-goal.md): the checks on the goal, its milestones and which rows sit under them.
4. [`answer.md`](status-judge/answer.md): the answer format, with an example.
