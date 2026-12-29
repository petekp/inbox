# Model usage and cost estimates

These figures are for Claude Code. Each call sends fixed instructions, then
a prompt that holds the new exchange. The instructions are marked for the
prompt cache. A call within 5 minutes of the last call of its kind reads
them from the cache, at a twentieth of the input price. After 5 idle
minutes, the next call writes them to the cache again, at 1.25 times the
input price. The prompt is never cached. Long turns can add Status calls
between replies.

| What the inbox adds | Input tokens | Output tokens | Estimated cost |
|---|---|---|---|
| A Sonnet call after each of Claude's replies, to update the inbox | 3,657 on a short exchange, about 3.4k of it instructions. The prompt grows with the reply, by up to about 15k more. | 183 on a short exchange, more when many rows change | About 0.3¢ on a short exchange, up to about 3.3¢ on a long one. About 0.8¢ more after 5 idle minutes. |
| A second Sonnet call, to write the Status tab | 8,300 on a short exchange, about 7.9k of it instructions. The prompt holds the same clipped exchange and the page as it was, so it grows like the first call's and by the page. A catch-up over a whole conversation reads more. | 449 on a short exchange | About 0.6¢ on a short exchange, up to about 4¢ on a long one. About 2¢ more after 5 idle minutes. |
| A third Sonnet call once you have been away for four hours, to say what changed. It runs at most once an hour while work goes on, and when you come back to changes it has not covered | Up to about 4k: under 500 of instructions, at most 4,000 characters of saved work and twelve pieces of replies | About 100 | About 0.4¢, up to about 1¢ |
| Its instructions and tools, sent with every request Claude makes | About 3.8k, cached: the guidance and three tool definitions | None | Under 0.1¢ per request |

The token counts in the first two rows were billed on December 20, 2026.
Each call ran once on Sonnet 5.5 through `claudeAsInboxModel` in
`evals/claude-model.ts`, with the shipped instructions and one eval case's
short exchange. That stand-in sends a slightly different request from the
mod, and writes its cache for an hour, so the two calls cost $0.054 in all.
The split between instructions and prompt, the long-exchange sizes and the
last two rows are estimates. They scale the text's length in bytes divided by 4
by the measured ratio, about 1.3. The code clips an exchange's message,
activity and reply to 46,500 characters in all.

The costs use Claude Sonnet 5.5's list prices on that date, from
[Anthropic's pricing page](https://platform.claude.com/docs/en/about-claude/pricing):
$2 per million input tokens, $2.50 to write the cache, $0.10 to read it,
and $10 per million output tokens.

On a Claude plan, these count toward your usage limits.

In Codex, the update after each reply runs through the `codex` binary inside
the desktop app, with your Codex sign-in. It makes two calls per reply and
can refresh Status during long turns. These calls count toward your plan's
usage. In an earlier measurement each call carried about 12,000 input
tokens of base instructions plus its own prompt.

In agy, the two calls after each reply ask for Claude Sonnet 5.5 through
`agy acp`, with your agy sign-in. Long turns can add Status calls there too.
No agy run has been measured.

## Models in omp

In omp, the inbox tries your `@inbox` role, then the newest Sonnet, then your
`@smol` role. The README's [omp setup instructions](../README.md#omp-model) show how to set
`@inbox`.

If `@inbox` is unset, or names a model omp cannot use, such as an unknown model
or one you are not signed in to, the inbox uses the next choice. The panel's
footer shows the model it uses. A model that omp can use but that fails when
called does not fall through: that update fails, and the next reply retries it.
Without a usable model, the footer says "no inbox model: set @inbox" and the
inbox cannot update.
