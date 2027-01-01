# Differences on purpose: what a met goal made

Part of [the look map](../looks.md#differences-on-purpose). The rules every look shares are in [their list of owners](owners-goal-result.md).

| Topic | Terminal | Desktop | Codex | Why | Where |
| --- | --- | --- | --- | --- | --- |
| What a met goal made (`goal-result`) | The Open button alone, under the goal's bar, with no picture. | The same button alone, as a native Button. | The whole picture under the goal's bar, with Open on its corner. The picture takes the press. While the picture's file is missing, its box shows for a moment on the first look and then gives way to the button alone. | The Claude pane has no element that draws a picture file. A terminal draws one only with its own graphics commands, which some terminals lack and tmux drops. The Codex page may load no file, so it learns that a picture is gone only when it asks the server for it. | `hooks/pane/pane-status-goal.tsx:resultBlock`, `codex/src/tab-result.tsx:ResultView` |
