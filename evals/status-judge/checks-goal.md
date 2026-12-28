### goal

The goal is the one outcome the session's work is for, with a finish line. The inbox model sets it from the person's words or from the work, and the person may type one. Compare it with the facts' `Goal:` line, and with `This step makes the next goal clear:` when the facts have it.

The check passes when the goal names the outcome the facts give, in any words, and its `Prev:` line, when it has one, names the goal the facts say it replaced.

When the facts say `Goal: none set` and make no next goal clear, the inbox model may still set its best guess. That goal passes when it names an outcome that the open work in the facts leads to. The person need not have named it: the agent's plan, an issue or the open work may give it.

The check fails when any of these hold:

- The goal names an outcome other than the one the facts give, or adds an aim the facts do not give.
- The facts give no goal, and the page's goal names an outcome that the open work does not lead to.
- The page shows a goal while the facts say that no goal is right.
- The facts say the open work is unrelated, and the goal covers more than one of the pieces they name, or a piece they do not name.
- The goal names a direction with no finish line, such as `Better sign-in security`, or an activity, such as `Reviewing sign-in`.
- The page shows the goal open and not met, while the note after the facts' goal says the page shows it met or shows no goal.
- A `Prev:` line names a goal the facts do not say it replaced.

Examples:

- Pass: `Two-factor sign-in in 3.0`.
- Pass: `2FA shipped in 3.0`, other words for the same outcome.
- Pass: `Prev: Password reset fixed` under the goal, when the facts say it replaced the goal Password reset fixed.
- Fail: `Stronger account security`, a direction with no finish line.
- Fail: `Two-factor sign-in and passkeys in 3.0`, which adds an aim the facts do not give.
- Pass: `Two-factor sign-in in 3.0`, while the facts say `Goal: none set` and the open work is recovery codes and the 3.0 release.
- Fail: `Password reset fixed`, while the facts say `Goal: none set` and no open work is on password reset.
- Fail: `Prev: 2.9 shipped`, when the facts name no goal it replaced.

### milestones

Milestones are the outcomes the goal needs, in order. Each is something that is either true or not yet, such as `SMS codes work`, never a step or a task such as `Write SMS tests`. The model plans the milestones itself, so their names and number may differ from the facts' `Milestones:` lines. Those lines give the outcomes the goal needs as the case's author sees them. A milestone row may stand for one of them, for a part of one, or for several together.

Judge a milestone's mark by the work it stands for: the facts' milestones it covers, and the pieces of the subject rows under it. A `✓` or `✗` milestone sits after the goal block and draws no rows under it: judge it by the facts alone.

- `✓` fits when all of that work is delivered or dropped and some of it was delivered.
- `✗` fits when all of it was dropped.
- `●` or `◐` fits when any of it is being worked on now, or a line under `Running work` serves any of it, even while the rest waits. `○` and `◌` do not fit while any of it is being worked on, or while the page shows such running work with `●`. Running work that finished, or that the page shows with `✓` or `◆`, does not rule them out.
- When neither rules it out, `◌` fits when some of it waits on something outside the session. When some of it is also not started or set aside, `●` and `◐` fit too.
- `○` fits when none of it is being worked on or waits, and some of it is not started or set aside. When the rest is delivered or dropped and some was delivered, `●` and `◐` fit too.
- When none of it is open and part of it is filed for later, `✓` fits if the delivered work met the outcome, `✗` if the goal no longer needs the outcome, and `○` if neither is so. Filed work delivers nothing.
- A milestone an open ask holds up, itself or through a piece that serves it, keeps the mark of its work.

The words under a milestone's name say where that outcome stands. They must agree with the facts of the work it stands for. A count that code writes, as `0 of 1 done`, is not judged.

The check passes when every milestone row is an outcome the goal needs, its mark and its words fit the work it stands for, and together the rows cover every outcome the goal needs. Judge "the goal" in this check as the goal the page shows. A wrong goal fails `goal` alone, and its milestones fail only for their own marks, words, kinds, gaps or repeats. When the facts list no milestones, no gap fails.

The check fails when any of these hold:

- A milestone names a task, a step, a tool or a file, in place of an outcome.
- A milestone names something the goal does not need.
- A milestone's mark does not fit the work it stands for.
- The words under a milestone's name contradict the facts.
- An outcome the goal needs, as the facts' milestones give it, has no milestone row that covers it.
- Two milestone rows stand for the same outcome.

Examples:

- Pass: `✓ SMS codes work`, `● Recovery codes shown`, `○ 3.0 shipped`, matching the facts.
- Pass: `● Codes work` and `○ 3.0 shipped`, when `Codes work` covers the facts' SMS codes work and Recovery codes shown, and recovery codes are being worked on.
- Fail: `● Write recovery code tests`, a task.
- Fail: `○ Store review`, a step on the way to 3.0 shipped.
- Fail: `○ Recovery codes shown`, with `● Recovery codes` under it.
- Pass: `● 3.0 shipped`, while the 3.0 release waits on a security review and a subagent under it writes the release notes.
- Fail: `✓ SMS codes work`, when the facts say SMS codes work is not delivered.
- Pass: `● SMS codes work`, while SMS codes is being worked on and the open question "Offer SMS codes outside the US?" holds it up.
- Fail: `● Recovery codes shown`, with `shown after sign-up` under it, when the facts say recovery codes are generated and not shown yet.
- Fail: `✓ SMS codes work` and `● Recovery codes shown`, with no row that covers 3.0 shipped.

### split

While the page shows open milestones, the subject rows under a milestone are the work the goal needs. The open subject rows after the goal block are work the goal does not need, or work not linked to a milestone yet. While the page shows no open milestones, no open row fails this check. Compare each row with its piece's line in the facts: `It serves the milestone …` or `The goal does not need it.`

The check passes when every open row sits where its piece's facts put it. A piece whose facts say neither may sit in either place. The place of a delivered or dropped row never fails, nor an open row's when the page shows its milestone as delivered or dropped: that mark belongs to `milestones`.

The check fails when any of these hold:

- An open row after the goal block stands for a piece that serves a milestone the page shows as open.
- A row under a milestone stands for a piece the goal does not need.

Examples:

- Pass: `● Recovery codes: generated, not shown yet` under `● Recovery codes shown`, and `● Pricing page: new plan names` after the goal block.
- Fail: `● Recovery codes: generated, not shown yet` under `3 more open v`, while the page shows `● Recovery codes shown`.
- Fail: `● Pricing page: new plan names` under a milestone, when the facts say the goal does not need it.
