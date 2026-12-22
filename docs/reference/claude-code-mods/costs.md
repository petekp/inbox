# What the inbox's model calls cost

Part of [Claude Code mods](../claude-code-mods.md).

No public doc mentions mods, `$.model.complete` or `$.model.fork` in its billing, usage or caching text. [COST; MC; PCACHE; DU; MU] Everything below about how a mod call is billed comes from the types or is labeled inference.

## How a mod call is made and billed

- `$.model.complete` "Runs one text completion through the session's own API client". It sends "No tools, no history, no system prompt beyond the CLI's identity block and `request.system`." [T: `model.complete`]
- Inference: it bills like the session. A subscriber's call draws on the five-hour and weekly windows, which are "shared with Claude chat and Cowork" on Team and Enterprise. An API or cloud user pays per token. [COST#claude-for-teams-and-enterprise] The README says "On a Claude plan, these count toward your usage limits" (`README.md:70-71`). No doc confirms it.
- Model-specific limits exist: "'You've hit your Opus limit' or 'You've hit your Sonnet limit'". [COST#when-a-developer-asks-about-a-limit] Inference: a person working on Opus can hit the Sonnet limit, so only the inbox's call fails. The types report that as `isAnswered: false` with `reason: 'api-error'` and an `error` such as `rate_limit`. [T: `ModelCompleteResult`]
- Claude Code's own prompt suggestions skip "while your account is close to or at its usage limit". [COST#background-token-usage] A mod can read `$.session.usage().rateLimits` (`percentUsed`). The list is "empty off a subscription". [T: `session.usage`]
- The inbox's two calls (the ledger call and the results call, each through `askInboxModel`): `MODEL = 'sonnet'` (`hooks/mod/inbox-model.ts:MODEL`); one cached `system` block, `maxTokens: 1600`, `effort: 'low'` (`hooks/mod/mod-host.ts:askInboxModel`); a 45-second timeout (`hooks/mod/mod-host.ts:sessionHost`). The catch-up uses `$.model.fork` (`hooks/mod/mod-updates.ts:catchUpReply`).
- A live capture shows what the ledger and Status calls send. It ran on CLI 2.1.354 on 2026-12-21 (matching the earlier CLI 2.1.353 capture on 2026-12-18 except for the model id), in an `env -i` session with its own config, home and state folders, an API key and a local stand-in for the Messages API, after one prompt. The request has `model: claude-sonnet-5-6` (`claude-sonnet-5-5` on 2.1.353), `max_tokens: 3648` where the call asks for 1,600, and `output_config: {effort: 'low'}`. It has no `thinking`, `tools`, `context_management` or `stream`. Its `system` holds two blocks: a line `x-anthropic-billing-header: cc_version=…; cc_entrypoint=cli;` with no folder paths, then the inbox's text marked `cache_control`. The prompt is one user message, a plain string. No identity sentence and no environment message went with it. The sign-in was an API key, so a subscription sign-in may differ, and only `maxTokens: 1600` was tried, so the extra 2,048 tokens may not hold for other values. The request's `anthropic-beta` header held five betas: `claude-code-20250219`, `interleaved-thinking-2025-05-14`, `redact-thinking-2026-02-12`, `context-management-2025-06-27` and `effort-2025-11-24`.
- A bare `claude -p` sends more than the mod. `claudeAsInboxModel` in `evals/claude-model.ts` removes its thinking field, 128,000-token cap, environment message and most betas. On CLI 2.1.354 it sends `claude-code`, `interleaved-thinking`, `effort` and `fallback-credit-2026-06-01` (which the mod does not send), and not the mod's `context-management` or `redact-thinking`, because `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` drops both. It also keeps an identity line, streaming, an empty tool list and `cc_entrypoint=sdk-cli` where the mod sends `cli`, and it marks the user message for caching, which the mod does not. A model's answer to such a request may differ from the mod's in ways no capture has measured.
- Whether a reply that runs into the cap is applied was tried in a test session with its own config and state folders and a local server in place of the API, so no model ran. The mod applied the whole text of a 2,500-token reply and of a reply the server stopped at the 3,648-token cap, and made one request for each. `claude -p` does not return a reply cut at the cap. It sends the cut reply back and asks again, up to four requests, and exits with an error. `claudeAsInboxModel` reports that as a failed call, and both suites end that case ungraded without a retry.
- In the Sonnet samples through `claudeAsInboxModel`, each call cost a fixed $0.00085 plus $10 per million output tokens, which fits the whole prompt being read from the cache. Inference: a mod call that misses the cache pays more, so the recorded cost is a lower bound on the mod's.

## `sonnet` is not one model

| Provider | `sonnet` resolves to | Price per million tokens (input / output) | Source |
|---|---|---|---|
| Anthropic API | Sonnet 5.5 (since 2.1.284) | $2 / $10; cache hit $0.10; 5-minute write $2.50 | [MC#model-aliases; PRICE#model-pricing] |
| Claude Platform on AWS | Sonnet 4.6 | $3 / $15 | [MC#model-aliases; PRICE] |
| Bedrock, Google Agent Platform, Foundry | Sonnet 4.5 | $3 / $15; regional endpoints add 10% | [MC#model-aliases; PRICE] |

- `ANTHROPIC_DEFAULT_SONNET_MODEL` redirects the alias. [MC#environment-variables]
- The model "is resolved and allowlist-checked like a `--model` value". [T: `ModelCompleteRequest.model`]
- Sonnet 4.5 is not in the effort table ("Models not listed here do not support effort"), so `effort: 'low'` is dropped there. [MC#adjust-effort-level; T: "dropped where it does not"]
- "You can't turn thinking off on Opus 5.5, Sonnet 5.5, Haiku 5.5, or the Fable models." "Thinking tokens are billed as output tokens". [MC#extended-thinking; COST#adjust-extended-thinking] The mod's request has no `thinking` field. Two raw `claude -p` calls with the same request fields reported 0 thinking tokens. The mod's own calls do not think. A copy of the mod sent three ledger calls and three Status calls to Sonnet under a claude.ai sign-in, and each reported 0 thinking tokens. One of those Status calls read the prompt of the Status suite's `long-turn` step 3 and spent 157 output tokens. On that prompt, all 24 `claudeAsInboxModel` calls reported thinking tokens, a median of 391, and so did 24 calls that sent `thinking: {type: 'adaptive'}`. [eval-trust-follow-ups-calls.md](../../plans/eval-trust-follow-ups-calls.md) lists how the stand-in's request differs.
- The mod cannot tell which model answered. `ModelCompleteResult` has no model field. A `model.complete` hook sees the model "as the request named it". [T]

## A blocked `sonnet` has three outcomes

| Source | What happens |
|---|---|
| Types | "Only a request the engine refuses to send (a blocked model, a bad cap) rejects." The promise throws. [T: `model.complete`] |
| `deniedModels` docs | "If a hook or background request names a model that `deniedModels` blocks … that request runs on the session's model instead." [MC#block-specific-models-or-versions] |
| Allowlist or Enterprise org restriction | Claude Code "substitutes the newest version of the family" that is permitted, for example Sonnet 5. [MC#restrict-model-selection; MC#organization-model-restrictions] |

Inference: the inbox must handle a thrown rejection, not only `isAnswered: false`. A silent switch to Opus 5.5 doubles the per-token price.

## Prompt caching

- Mod cache marks: "a call within five minutes that opens with the same text reads it there". [T: `ModelCompleteRequest`] That matches the docs' "everything else" bucket, which gets five minutes. [PCACHE#which-ttl-each-request-gets]
- The minimum cacheable length is 512 tokens for Sonnet 5.5 and 1,024 for Sonnet 5, 4.6 and 4.5. "Shorter prompts cannot be cached … no error is returned." [PCACHE-API#cache-limitations]
- Third-party providers and gateways: "text marked here is found again only while `prompt` opens the same: mark it there." [T] The inbox marks only `system`. Inference: on Bedrock, Vertex, Foundry or a gateway the inbox may pay full input price every call.
- "A gateway that converts block-form system content to a plain string drops the marker the same way." [PCACHE#where-the-cache-lives]
- `DISABLE_PROMPT_CACHING` and `DISABLE_PROMPT_CACHING_SONNET` in managed `env` turn caching off. [PCACHE#disable-prompt-caching] Both cache counts then read zero.
- "In Claude Code, the cache is effectively scoped to one machine and directory. The system prompt embeds your auto memory paths". [PCACHE#cache-scope] Whether the CLI identity block in front of the mod's `request.system` holds such paths is unknown for a subscription sign-in. The one API-key capture, above, held only a header line with no paths, and two directories were not compared. That decides whether open sessions share one cache entry.
- Tool lists: "the cache invalidates when the set of tool definitions in the request changes between turns." Plugin skills, hooks and monitors "never invalidate". Mods are not mentioned. [PCACHE#connecting-or-removing-an-mcp-server; PCACHE#plugin-components-that-keep-the-cache] Inference: registering the inbox's tools at `session.attach` or on hot reload may cost one uncached re-read of the main conversation.
- `$.model.fork` re-sends "The main thread's last request again (its model, system prompt, tools, messages) with `prompt` after it: every tool denied, its own tail never cached, the prefix billed afresh once the entry lapsed or after `/model`." [T: `model.fork`] A fork's "first request reads the parent's cache". [PCACHE#subagents-and-the-cache] So the catch-up runs on the session's model. Inference: a cold fork of a 200k-token Opus 5.5 conversation costs $0.80 to $1.60.

## The README figures

- README: "About 0.5¢ per reply, or 1¢ after 5 idle minutes"; instructions and tools "About 1,350, cached".
- Inference: a warm call (2k cached, 1.5k uncached, 100-250 out) at Sonnet 5.5 prices is 0.4-0.6¢. A cold call adds a 5-minute write, about 1¢. The figures match the Anthropic API. They are about 1.5 times low for Sonnet 4.5 or 4.6 on other providers.

## Where the cost shows up

- `claude plugin details inbox` (live): "Source: inbox@inline", Hooks (0), "Always-on: ~0 tok". It does not see the hooks module, its tools, its guidance text or its per-turn call. [PM#measure-what-a-plugin-costs]
- `/usage` attributes recent usage to "skills, subagents, plugins, and individual MCP servers". "An MCP server's share counts only the requests that consumed one of its tool results." [COST#plan-usage-breakdown] Whether the inbox's call appears is unknown.
- OTel `plugin.name` is set only for an active plugin skill or subagent. `query_source` is `main`, `subagent` or `auxiliary`. [MU#cost-counter] A mod call's category is unknown.
- `OTEL_LOG_RAW_API_BODIES=file:<dir>` writes `<dir>/index.jsonl` with `query_source` and `model` per response (2.1.274+). [MU] This is the cheapest way to see which model answered.
- `$.session.usage().cost` is "absent where the host keeps no ledger". [T: `session.usage`]
- "Claude Code doesn't report a plugin's usage back to its author." [PM#check-whether-a-plugin-is-used]

## Data handling

- Inference: the per-turn prompt re-sends Claude's reply and the ledger under the session's account terms: consumer training opt-in, 30-day or 5-year retention, commercial no-training, ZDR where enabled. [DU#data-training-policy; DU#data-retention]
- Telemetry "never include[s] your code, prompts, or file paths". [DU#telemetry-services] The opt-outs do not stop model calls.
- A survey "Yes" uploads "your conversation transcript, any subagent transcripts, and the raw session log file from disk". [DU#session-quality-surveys]
- Local transcripts are kept 30 days (`cleanupPeriodDays`). "Transcripts of sessions started or most recently continued in Claude Desktop or Cowork are exempt from that limit by default." [DU#data-retention]
