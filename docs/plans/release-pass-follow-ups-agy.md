# Antigravity in the release pass: follow-ups

Part of [Scripted release pass: follow-ups](release-pass-follow-ups.md). These are agy checks the 0.10.0 release pass runs. They move into `docs/release.md` when it gets a section for agy.

Status: building. Each item stays until the change that does it lands.

- **A press while the person has a draft in agy's prompt.** In a Herdr app terminal on the test machine, run agy with the inbox installed, and have the agent record a question. Type a few words into agy's prompt by hand, from the attached terminal, and leave them unsent. Press an answer in the Herdr look. `hc send` must type nothing while the draft stays. Then send or clear the draft: the answer must arrive on its own, and its row must read answered. If the draft stays longer than `draft_wait` (60 seconds by default, in `~/.config/herdr-core/config.toml`), write down what `hc send` does. Keys sent with `hc keys` do not count as a draft, so a scripted run cannot stand in for the hands. This check would catch an answer typed onto the end of a draft. agy then reads both as one message, the inbox cannot find its prompt, and the row reads unconfirmed, as a run on agy 1.5.28 showed with `hc keys`.
