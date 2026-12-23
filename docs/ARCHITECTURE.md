# Architecture

```
Edge window: React interface, xterm.js
        │ HTTP (JSON) and one WebSocket, 127.0.0.1, token
src/server/http.ts      routes, sign-in, output batches
src/server/deck.ts      application: projects, tasks, queue, messages
   ├─ src/core/         pure rules: board, paths, command, prompt, report
   ├─ store.ts          SQLite and log files
   ├─ sessions.ts       terminals (ConPTY) and piped programs, stop
   ├─ git.ts            read-only Git
   └─ guard.ts          separate process that ends agents after a crash
agents ── deckmsg (bin/) ── /agent/* with a token per session
```

## A task run
1. `decide` (pure) returns "start" or a reason to wait: dependency, conflict, retry time, approval, free agent.
2. `launchTask` reserves the agent and the paths before anything asynchronous happens, so two starts cannot overlap.
3. The state of changed files is captured, the prompt is built (rules, history, unread messages) and the program starts. Only then are the messages marked as read.
4. At the end the files are compared again, the session is recorded and the task moves on.

States: `todo → running → review → done`, plus `changes`, `failed` and `cancelled`. Waiting reasons are calculated, never stored. A task holds its paths while it is running, in review or waiting for corrections.

## Terminals and pipes
Agents that read the task from standard input run with pipes, because a pseudo console has no reliable end of input. All others run in a ConPTY terminal. Both appear in the same view.

Output goes to the log, to a ring buffer of 400 000 characters and, every 16 ms, to pages that watch the session. A page that falls behind receives the ring buffer again instead of slowing the agent down.

## Data
`%LOCALAPPDATA%\AgentDeck` (or `--data`): `agentdeck.db`, `logs/`, `prompts/` (temporary), `runtime.json` (port and secret for a second start; removed at exit), `error.log` after a failed start.

## Interface
The page loads one snapshot and loads it again after a "changed" notice. Terminal output, logs, diffs and search are separate requests.
