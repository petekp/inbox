# Owners: a question's points

Part of [the look map](../looks.md#who-owns-each-rule). A point is one part of a question that asks for one decision on several things, such as one of seven design rules. The person answers each with OK or a comment. The plan is in [Answering a question with several points](../plans/several-points.md).

No look draws points yet, and the `record` tool does not offer them, so no agent can record any.

| Rule | Owner | Read by |
| --- | --- | --- |
| What a point is. A question has 2 to 12, each with a name, its text and at most one preview. A point's first line is its name, without a number the agent wrote before it. No two points of a question share a name, since answers find their point by it. | `core/domain/question-points.ts:readRecordPoints`, with the limits in `core/domain/field-limits.ts` | `core/domain/record-input.ts:readRecordInput`, which reads `points` only for an agent whose record tool has the field, and refuses a record with points and options, notes or a recommendation. |
| A question has options or points. A record that gives one drops the other, except that a record of the same ask without its id never swaps points for options. The inbox model changes neither the points nor the options of a question with points. A question that copies one of the agent's open dialog questions takes no points, since its answer goes to the dialog. | `core/domain/record-update.ts:withPoints` and `withOptions`, and `core/domain/ledger-update.ts:applyUpdate` | `core/runtime/record-tool.ts` and `core/runtime/record-by-id.ts` |
| Which answers count after the agent changes the points. A record replaces the whole list. A point keeps the answer sent on the point of the same name. The answer counts while the point has the text and preview it was given to. | `core/domain/question-points.ts:recordedPoints` and `isAnswerCurrent` | The message below. |
| The message that answers points. It names every point it is about. A comment is always sent, and says so when the agent changed or removed its point since. An OK given to other words is not sent, and the message says the agent changed that point. Once every point is OK, it says only that. | `core/domain/press-messages.ts:messages` | No press sends it yet. |
