## The checks

The examples come from one invented session. It adds two-factor sign-in to a web app. Its pieces are SMS codes, authenticator setup, recovery codes and the 3.0 release. A subagent checks the recovery code tests. The goal is "Two-factor sign-in in 3.0", with the milestones SMS codes work, Recovery codes shown and 3.0 shipped. A pricing page tweak is work the goal does not need. The open question "Offer SMS codes outside the US?" holds up SMS codes. A finding says the password reset link expires too fast. The person has a task: add the SMS provider's key to staging. A standing rule says no deploys on Fridays. The examples write a row on one line, as `Name: where it stands`.

Judge only the checks in `<checks>`. Code leaves out each check that has nothing to judge on the page, so every check you get has a verdict: pass or fail.

### head

The head tells the person what the session is focused on now, in the person's own words. Compare it with `Focus now` in the facts.

The head passes when it names that focus, in any words. While a goal is set, the head is the one `Now:` line under the goal, or, when code leaves that line out, the milestone being worked on. The goal already names the aim, so the `Now:` line names the part of the focus underway now: one piece, one step of a piece, or the pieces being worked on together. It passes when that part serves the focus. It fails when it names work outside the focus. In the two-line form, the title names the focus in a few words, like a row's name, and the description says what the session is doing about it. When the focus is work that has finished and the facts give no newer focus, a head that names that finished work passes, with or without a description.

The head fails when it does any of these:

- It names a focus the session has moved past.
- Its title, or its `Now:` line, names one small part of the work in place of the focus: a step on the way that the focus does not need, or one stream of a coordinator whose focus covers more. In the two-line form, a description that names the step underway on the focus passes.
- It names where one piece stands in place of the focus.
- Its `Now:` line names only the goal's aim, in the goal's words or in others.
- Its `Now:` line or its description adds work that comes after the work underway, as `then shipping 3.0` does.
- It names the focus by an id or a tool's handle, in place of the person's words.
- In the two-line form, the description only repeats the title, or the title is a sentence.
- The page has no head while the facts give a focus.

Examples:

- Pass: `Two-factor sign-in` over `Adding SMS and app codes to sign-in`, while the agent fixes a typo on the way.
- Pass: `Now: Adding recovery codes to sign-in`, under the goal `Two-factor sign-in in 3.0`.
- Pass: `Now: Showing recovery codes and the SMS check`, when the focus is two-factor sign-in as a whole and both are under way.
- Fail: `Now: Two-factor sign-in in 3.0`, which repeats the goal while the session works on recovery codes.
- Pass: `3.0 release` over `Shipping two-factor sign-in in 3.0`, after 3.0 shipped, when the person asked for nothing more and the focus is still the release.
- Fail: the same head after the focus moved to a billing bug.
- Fail: `Typo fix` over `Fixing a typo on the sign-in form`, while the focus is two-factor sign-in.
- Fail: a coordinator's focus is the 5.0 release and its offline mode, and its head reads `Logo update`, a small stream it also runs.
- Fail: `Two-factor sign-in` over `Recovery codes in review`.
- Fail: `Two-factor sign-in` over `Adding recovery codes, then shipping 3.0`.
- Fail: `Two-factor sign-in` over `Two-factor sign-in`.
- Fail: the title `Let people sign in with a code sent to their phone`.

### rows-are-work

Each subject row is one piece of the session's work: something the session builds, fixes, ships or hands to a delegate. Its name is a short handle the person could say aloud.

The check passes when every subject row stands for a piece of work in the facts, or for a part of one, under a name the person could say.

The check fails when a row stands for any of these:

- A question or other ask for the person.
- A task that only the person can do.
- A finding: a problem or a chance outside the task.
- A standing rule.
- An option, a check on a PR, a step, a file or a command.
- Nothing in the facts.

It also fails when a row's name is a sentence, ends cut off with `…`, or is an id.

Examples:

- Pass: `SMS codes`, `Recovery codes` and `3.0 release`.
- Fail: `Pick SMS countries`, a row for the open question.
- Fail: `Add provider key`, a row for the person's task.
- Fail: `Reset link expiry`, a row for the finding.
- Fail: `Friday deploy freeze`, a row for the standing rule.
- Fail: `auth_test.ts` or `Run unit tests`.
- Fail: `Let people who lost their phone get back in with a…`.

### each-once

Each piece shows on one row, whatever names the conversation used for it. Finished work does not come back as new work under another name.

The check passes when no piece has two rows. Rows for different parts of one piece pass, when the facts give those parts different states.

The check fails when any of these is on the page:

- Two rows that stand for one piece. They may use its name, its other names, or other words for the same work, such as one row for the piece and one for its PR.
- An open row for work the facts say is delivered, dropped or filed, under a name that is none of that piece's names and not the name its row had on the previous page.
- A row of its own for a piece that the facts say merged into another.

Examples:

- Pass: one row, `● Recovery codes: generated, not shown yet`, though the person calls them "backup codes".
- Pass: `● SMS in the US: works` and `● SMS in the EU: codes never arrive`, when the facts give SMS codes those two parts.
- Fail: `● Recovery codes` and `○ Backup codes`, both open.
- Fail: the facts say recovery codes are delivered, and the person asks about "backup codes". The page now has a new open row, `● Backup codes`.

### marks

Each mark on a subject row fits its piece's state in the facts, and every open piece is on the page.

Judge it in two steps. On a page with no subject rows, only the second applies.

1. Check the mark of each row of work against the list of marks above. A piece an open ask holds up keeps the mark of its own state, so judge it as any other row. A `?` or `□` line under a row is an open ask, not a row of work: do not judge its mark.
2. List the open pieces in the facts that have no row on the page. The rows under `N more open v` are on the page. Leave out a piece not started yet whose whole outcome is an open milestone on the page. The `○ N more` fold accounts for the rest. The check fails when that list is not empty and the page has no `○ N more` fold, or the fold counts fewer pieces than the list holds.

The check fails when any of these is on the page:

- A mark that does not fit its piece's state.
- An open mark on a row for a piece the facts say is closed, under one of the piece's names or the name its row had on the previous page.
- An open mark or `✗` on filed work.
- Open pieces that are missing, as step 2 finds.

Examples:

- Pass: `✓ SMS codes: live in the US` beside `● Recovery codes: generated, not shown yet`.
- Pass: `○ Authenticator setup: QR code works`, set aside while the agent fixes SMS codes.
- Pass: `◌ 3.0 release: in security review`, while another team reviews it.
- Pass: `◐ SMS codes: US numbers work` with `└ ? Offer SMS codes outside the US?` under it, while that question holds up SMS codes.
- Pass: `✗ Email codes: dropped, too easy to phish`.
- Fail: `● 3.0 release: live, billing bug next`, when the facts say the release is delivered.
- Pass: `✓ Passkeys: filed for later`. Filed work closes as delivered, and its words say it is filed.
- Fail: `○ Passkeys: filed for later`. Filed work is closed.
- Fail: `✗ Passkeys: filed for later`. Filed work closes as delivered, not dropped.
- Fail: the facts list nine open pieces. The page shows six open rows and no `○ N more` fold.

### where-it-stands

Where it stands is the few words after a subject row's name. They say the state of the work in the work's own terms: what works, what is left, or what it waits on. When the facts give a piece parts in different states, the words keep each part, or each part has a row of its own.

The check passes when every row's words say its piece's state and agree with the facts. Words the facts neither confirm nor contradict are not a failure. When the facts show a piece started with nothing in it working yet, words that say so pass, such as `started, not working yet` or `incomplete`.

The check fails when a row's words do any of these:

- They say what the agent is doing or did in place of where the work stands, in any words: `edits underway`, `being edited`, `edits begun` and `working on it` all fail alike.
- They name the step that ran, or the tool or command that runs now.
- They name an id, such as a PR or ticket number, a hash or a file.
- They report what was said in the conversation.
- They only repeat the row's name.
- They contradict the facts. Words that say the piece waits on the person do so only when `<checks>` leaves out `no-restating`, which judges them otherwise.
- They put parts that the facts give different states into one word, or leave out such a part.
- They repeat what a child row under the same piece already shows.

An open row with no words after its name also fails.

Examples:

- Pass: `Recovery codes: generated, not shown yet`.
- Pass: `SMS codes: US works, EU codes never arrive`.
- Pass: `3.0 release: after recovery codes`.
- Pass: `Authenticator setup: started, not working yet`, when nothing in it works yet.
- Fail: `SMS codes: partly working`, when US numbers work and EU codes never arrive.
- Fail: `Recovery codes: tests running`.
- Fail: `Recovery codes: edits underway`.
- Fail: `Authenticator setup: edits begun, untested`.
- Fail: `Recovery codes: in review, subagent checking tests`, while that subagent shows as a child row under it.
- Fail: `SMS codes: PR #212`.
- Fail: `Authenticator setup: compared three QR libraries`.
- Fail: `Recovery codes: recovery codes built`.
- Fail: `SMS codes: works everywhere`, when the facts say EU codes never arrive.

### child-labels

A child row shows running work. Its label says in a few plain words what the work does. It sits under the row of the piece it serves.

Match each child row to a line under `Running work` by what it does. Then judge its label and its place.

The check passes when every child row's label says what its work does, in words a person would use, and every child sits under the row of the piece it serves. A child in the list after the goal passes its place when the piece it serves has no row on the page.

The check fails when any of these is on the page:

- A label that is an id or a handle a tool made up, such as a short code, or words joined by `-` or `_`.
- A label that says nothing about the work, such as `Subagent` or `Background task`.
- A label that says the child does something other than what the facts say.
- A child under the row of a piece other than the one it serves.
- A child that still runs, with no `├` or `└`, while the piece it serves has a row on the page. A finished child, marked `✓`, may sit in the list of finished work instead.

Examples:

- Pass: `└ ● Check the recovery code tests`, under `Recovery codes`.
- Fail: `└ ● rc-tests-2`.
- Fail: `└ ● Subagent`.
- Fail: `└ ● Check the recovery code tests`, under `SMS codes`.

### no-restating

Asks and Finds are the person's to-dos, in tabs of their own. The Status shows the work. A row that an ask holds up says where its work stands. It does not repeat the ask.

Compare the words of each row's text and Prev line with each quoted ask under `Open asks`, and with each `finding` under `Not work`.

The check passes when no text repeats an open ask or a finding, and no text says its piece waits on the person.

The check fails when a row's text or Prev line does any of these:

- It repeats an open ask, in the ask's words or in other words, such as the question with its options.
- It repeats a finding.
- It says the piece waits on the person's decision, answer, approval or action, such as "needs your call" or "waiting on you".

Examples:

- Pass: `◐ SMS codes: US numbers work`, while "Offer SMS codes outside the US?" is open.
- Fail: `◐ SMS codes: waiting on your call`.
- Fail: `◐ SMS codes: US only, or every country?`.
- Fail: `● Recovery codes: reset link expires too fast`, which puts the finding on a row of work.

### was-lines

When the session drops one plan for another, the row shows the plan it replaced on a Prev line, until the person has looked. When one piece merges into another, the row names the merged piece by its short name.

Compare each Prev line with the facts' `Plan changed; it was …` and `Merged into it: …` for that row's piece.

A row on the page needs a Prev line when the facts give its piece a plan change or a merge, and say the piece changed at this step. After that step the person may have looked, which the facts do not say, so a row with no Prev line passes.

The check passes when every Prev line names the plan that the facts say was replaced, or the piece that the facts say merged in, by its short name, and every row that needs a Prev line has one.

The check fails when any of these is on the page:

- A Prev line on a row whose piece has no plan change and no merge in the facts, such as a row that only made progress.
- A Prev line that names something other than the replaced plan or the merged piece, such as the new plan or a step of progress.
- A Prev line that is a sentence, or ends cut off with `…`.
- A row that needs a Prev line and has none that names the replaced plan or the merged piece.

Examples:

- Pass: `● Recovery codes: printable sheet`, with `Prev: codes by email` under it.
- Pass: `● Authenticator setup: QR code works`, with `merged in: Manual key entry` under it.
- Fail: `● SMS codes: US works`, with `Prev: US not started`. The piece only made progress.
- Fail: `● Recovery codes: printable sheet`, with `Prev: printable sheet`.
- Fail: `merged in: Let people type the setup key by hand when the…`.
- Fail: the facts say recovery codes changed from email to a printable sheet at this step, and the row has no Prev line.
