# Files: shared modules for a question's body and previews

Part of [the look map](../looks.md#files).

| File | Role |
| --- | --- |
| `core/domain/question-checks.ts` | Shared module. A recorded question's body: its context, a note on each option and each option's preview, and how a record of the open question replaces them. What a recorded question or task lacks, which the record tool's answer names so the agent can record it again, including an approval with nothing to look at. It names only fields the agent's record tool has. |
| `core/domain/record-input.ts` | Shared module. Reads a `record` call: options given as text or as objects with a label and a description, `option_notes` as a list or keyed by option text, `rec` as an option's text or index, and steps, where a task keeps http links to private hosts and plain instructions. Lists every problem with the call, so one refusal names them all. |
| `core/domain/record-update.ts` | Shared module. An open question, task or finding with the fields a record by its `id` gives, and the names of the fields that changed. New options drop the notes, previews and recommendation of options that are gone. |
| `core/domain/field-limits.ts` | Shared module. The most characters each text field of a `record`, `close` or `order_prs` call may have, and the answer that refuses a call with a longer one and names the field, so a row never shows text cut off. |
| `core/domain/option-previews.ts` | Shared module. Reads the record tool's `previews`, one absolute file path or https link for each option. Builds the previews page's data for the comparison page template, with the recommended option first, and the open that Open previews runs. |
| `core/runtime/preview-pages.ts` | Shared module. Where a session's previews pages go, `previews/<host>-<session>-<item>.html` under the inbox's state folder. `withPreviewPages` names each open question's page on its item, and `writePreviewPages` writes those pages from the comparison page template and removes the session's others. Each host supplies the file calls and runs both after each inbox tool call: record, close or order_prs. Writes for one session run in the order they were called. A closed question's page stays for 14 days, so Undo finds it, and any page unchanged for 14 days is removed. |
