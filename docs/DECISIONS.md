# Decisions

## 1. Relation to the existing AI Orchestrator
The author already has a private local tool, AI Orchestrator, with a similar goal. It was read, not changed, on 2026-12-23.

| | AI Orchestrator | AgentDeck |
|---|---|---|
| Agents | Three fixed ones tied to the author's accounts | Any CLI, editable, no account knowledge |
| Execution | One-shot runs with parsed JSON output | Real terminals or pipes, output is not interpreted |
| Coordination | Run modes, joint planning, tags parsed from output | Task board with explicit rules; `deckmsg` tool with a token per session |
| File safety | Git worktree and branch per agent, automatic merge | One working copy, path ownership checked with Git, no write access to Git |
| Permissions | Chooses permission modes and hooks per tool | Never chooses them; the user approves the exact command |
| Extras | Quotas, night mode, backups, revert | Not included |

**Decision:** write AgentDeck from scratch and copy no code. The older source is bound to personal profiles, Turkish texts and two vendors' output formats, and carries no licence file. Common ideas (ending a process tree with `taskkill`, waiting for free agents, recovery after a crash) were implemented anew. No token, session, history, account name or personal path was taken over.

## 2. TypeScript and Node.js instead of .NET and WebView2
The first scope proposed .NET. The project tracker suggests TypeScript for this project. Node.js has a proven ConPTY binding, the interface and server share types, and `node:sqlite` avoids a native database package. Cost: the package contains the Node.js runtime.

## 3. Edge app window instead of Electron
A local server with an Edge app window avoids shipping a second browser. Agents keep running when the window is closed; AgentDeck ends one minute after the last window closes if nothing runs.

## 4. Guard process instead of a Job Object
A Job Object needs native code. `taskkill /T` ends the tree on stop, and a small guard process does it when AgentDeck is killed. Weaker case: a process whose parent has already ended is no longer part of the tree.

## 5. Releasing ended terminals
node-pty 1.1.0 keeps a thread and handles open after a normal exit, and its public `kill()` prints an error for ended programs. `releaseTerminal` closes them through internal fields. The version is therefore pinned; tests fail (the process does not end) if this breaks.

## 6. Ownership instead of worktrees
One working copy is easy to understand and works without Git. Ownership is a coordination rule, not a lock. Worktrees per task may come later.

## 7. F6 leaves the terminal
The first scope named Ctrl+Shift+Esc, which opens the Windows Task Manager.
