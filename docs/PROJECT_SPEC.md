# AgentDeck — Project Specification

> This is the original scope from the planning stage. Where the implementation differs (technology, window, F6 key), [DECISIONS.md](DECISIONS.md) applies.

AgentDeck is a local control tower for command-line AI agents. It runs several CLI tools side by side in real terminals, gives them tasks in order, and keeps them from editing the same files.

## Audience and problem
- Developers who use Claude Code, Codex, Antigravity, Aider or local model runners at the same time.
- Today this means many loose terminal windows, no shared task list, agents overwriting each other, and no record of what was done.

## What is different
1. Works with any CLI through an editable adapter; nothing is hard-wired to one vendor.
2. File ownership is checked against real Git changes, not only declared.
3. It never adds permission-bypass flags on its own and shows the exact command before the first start.
4. Local only: no AgentDeck account, no API calls, no telemetry.

## Functional requirements
| ID | Requirement |
|---|---|
| FR-01 | Several terminal sessions at once |
| FR-02 | Configurable adapters: Claude, Codex, Antigravity, custom |
| FR-03 | Local model runners (for example Ollama) as adapters |
| FR-04 | Live terminal with colour, resize, copy, paste and search |
| FR-05 | Task queue |
| FR-06 | Hand-over of a task from one agent to another |
| FR-07 | Task dependencies |
| FR-08 | File ownership per task |
| FR-09 | Conflict check for overlapping ownership and for changed files outside ownership |
| FR-10 | Project progress panel |
| FR-11 | Git changes: status, diff, branch, recent commits (read only) |
| FR-12 | Mutual review workflow: work, review by another agent, changes requested, approved |
| FR-13 | Session history with searchable output |
| FR-14 | Controlled retry after failure |
| FR-15 | Work reports in Markdown |
| FR-16 | Safe stop of a whole process tree |
| FR-17 | Working directory per project |
| FR-18 | Command approval by the user, bound to the exact command |
| FR-19 | Agent permission limits are never changed by AgentDeck |
| FR-20 | Turkish and English, light and dark theme, first-use guide |

## Technical requirements
Windows 10 1809+ (ConPTY) / 11 x64, WebView2 Runtime. Git is optional; without it the Git panel explains what is missing. CLI tools are installed and signed in by the user.

## Data model
- **Project**: `id, name, folder`
- **Adapter**: `id, name, command, args[], promptMode (argument | stdin | type), promptArgs[], env names, notes`
- **Task**: `id, projectId, title, prompt, adapterId, reviewerId, paths[], dependsOn[], status, attempts, maxAttempts`
- **Session**: `id, projectId, taskId?, adapterId, command, startedAt, endedAt, exitCode, status, logFile`
- **Approval**: `commandHash, folder, approvedAt`

Task states: `todo → running → review → done`, with `failed`, `blocked`, `changes` and `cancelled`.

## User scenarios
1. Two agents work on two features in one repository; AgentDeck refuses to start a third task that touches the same folder.
2. A task ends, the reviewer agent starts with the diff as context, asks for changes, and the task returns to the queue.
3. At the end of the day the user exports a report of tasks, sessions, exit codes and changed files.

## Error scenarios
CLI not found, CLI exits at once, not signed in (the tool shows its own message), folder deleted, not a Git repository, dependency cycle, agent stuck without output, app closed during a run, very large output.

## Performance targets
| Metric | Target |
|---|---|
| Terminal throughput | 10 MB of output without freezing the window |
| Key press to echo | < 50 ms |
| 8 idle sessions | < 2 % CPU |
| Stop a process tree | < 3 s |

## Hardware and distribution
4 GB RAM plus what the CLI tools need. Portable zip (self-contained).
