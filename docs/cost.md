# Cost

These estimates come from earlier Claude Code runs. Long turns can add
Status calls between replies.

| What the inbox adds | Tokens | Estimated cost at the time |
|---|---|---|
| A Sonnet call after each of Claude's replies, to update the inbox | 3–4k in, about 2k of it cached. 100–250 out. | About 0.5¢ per reply, or 1¢ after 5 idle minutes |
| A second Sonnet call, to write the Status tab | About 1.2k in and 14–44 out on a short exchange (three eval runs: 1,175–1,214 in). A catch-up over a conversation reads more: 1,358 in and 100 out in the one run. | Less than the first call, which reads about 3k in |
| Its instructions and tools, sent with every request Claude makes | About 1,350, cached | Under 0.1¢ per request |

On a Claude plan, these count toward your usage limits.

In Codex, the update after each reply runs through the `codex` binary inside
the desktop app, with your Codex sign-in. It makes two calls per reply and
can refresh Status during long turns. These calls count toward your plan's
usage. In an earlier measurement each call carried about 12,000 input
tokens of base instructions plus its own prompt.

In agy, the two calls after each reply ask for Claude Sonnet 5.5 through
`agy acp`, with your agy sign-in. Long turns can add Status calls there too.
No agy run has been measured.
