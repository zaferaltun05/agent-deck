# Changelog

## 0.1.1 (not published)

- Fixed: messages were marked as read before the agent's program started. When the start failed, no later run received them.
- Fixed: `taskkill` and `rundll32` are always taken from the Windows folder, so a program of the same name earlier in PATH cannot replace them.

## 0.1.0 (not published)

First version: agents and command approval, live terminals, task queue with dependencies, ownership, retries, hand-over and review, team messages with `deckmsg`, read-only Git view, history with search, Markdown report, English and Turkish, two themes, portable Windows package.
