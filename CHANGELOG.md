# Changelog

## 0.1.1 - 2026-12-23

First public release.

- Fixed: messages were marked as read before the agent's program started. When the start failed, no later run received them.
- Changed: a prompt contains at most 20,000 characters of messages, fewer when the prompt is an argument. The others stay unread and the agent is told how to read them.
- Fixed: a change that Git cannot show is explained instead of reported as an internal error.
- Fixed: `taskkill` and `rundll32` are always taken from the Windows folder, so a program of the same name earlier in PATH cannot replace them.

## 0.1.0 - internal, never released

First version: agents and command approval, live terminals, task queue with dependencies, ownership, retries, hand-over and review, team messages with `deckmsg`, read-only Git view, history with search, Markdown report, English and Turkish, two themes, portable Windows package.
