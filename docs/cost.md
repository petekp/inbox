# Cost

These figures are for Claude Code. Each call sends fixed instructions, then
a prompt that holds the new exchange. The instructions are marked for the
prompt cache. A call within 5 minutes of the last call of its kind reads
them from the cache, at a twentieth of the input price. After 5 idle
minutes, the next call writes them to the cache again, at 1.25 times the
input price. The prompt is never cached. Long turns can add Status calls
between replies.

| What the inbox adds | Input tokens | Output tokens | Estimated cost |
|---|---|---|---|
| A Sonnet call after each of Claude's replies, to update the inbox | About 2.5k of instructions, cached, and a prompt, not cached. The prompt is a few hundred tokens for a short exchange. It grows with the reply, up to about 5k plus the open rows. | 100–250 | Under 0.5¢ for a short exchange, up to about 1.5¢ for a long one. About 0.6¢ more after 5 idle minutes. |
| A second Sonnet call, to write the Status tab | About 6.2k of instructions, cached, and a prompt, not cached. The prompt holds the same clipped exchange and the page as it was, so it is larger by the page. A catch-up over a whole conversation reads more. | Tens on a short exchange, more when the page changes a lot | Under 0.5¢ for a short exchange, up to about 1.5¢ for a long one. About 1.5¢ more after 5 idle minutes. |
| Its instructions and tools, sent with every request Claude makes | About 2.9k, cached: about 1k of guidance and 1.9k of tool definitions | None | Under 0.1¢ per request |

The instruction sizes are the text's length in bytes divided by 4, for the
code as of December 20, 2026. The prompt sizes come from the eval cases'
prompts and the limits the code clips each part of an exchange to.
The costs use Claude Sonnet 5.5's list prices on that date: $2 per million
input tokens, $2.50 to write the cache, $0.10 to read it, and $10 per
million output tokens. No billed call measured them.

On a Claude plan, these count toward your usage limits.

In Codex, the update after each reply runs through the `codex` binary inside
the desktop app, with your Codex sign-in. It makes two calls per reply and
can refresh Status during long turns. These calls count toward your plan's
usage. In an earlier measurement each call carried about 12,000 input
tokens of base instructions plus its own prompt.

In agy, the two calls after each reply ask for Claude Sonnet 5.5 through
`agy acp`, with your agy sign-in. Long turns can add Status calls there too.
No agy run has been measured.
