# Differences on purpose: replies in the Exact apps

Part of [the look map](../looks.md#differences-on-purpose).

The Exact web and iOS looks draw these the same. Like their own tables, this one compares them with the Codex tab.

| Topic | Exact web and iOS looks | Why | Where |
| --- | --- | --- | --- |
| A sent reply's words | From the press on, the row says "Sending:" with the reply's words, also while other replies go out. The other looks say "Sending…" until the host has the reply. | The app can reach its host over a slow connection, and the words would be out of view until the host answers. | `exact/app-reply-words.contract` |
