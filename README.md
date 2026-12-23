<p align="center"><img src="assets/logo.svg" width="96" alt=""></p>

# AgentDeck

A local control tower for command-line AI agents. AgentDeck runs the tools you already use (Claude Code, Codex, Antigravity, Aider, Ollama or any other CLI) side by side in real terminals, hands out tasks, keeps agents out of each other's files and lets one agent review the work of another.

[Türkçe](README.tr.md) · [User guide](docs/USER_GUIDE.md) · [Architecture](docs/ARCHITECTURE.md)

![Tower view with three sessions](docs/screenshots/tower-dark-en.png)

*The pictures show test agents (small scripts), not real AI output.*

## Features

- **Live terminals:** real Windows terminals (ConPTY) with colour, resize, copy, paste and search; one, two or four at a time.
- **Task queue:** dependencies, run limits, controlled retries and parallel work. A task without an agent goes to the free agent with the fewest runs.
- **File ownership:** each task owns paths. Overlapping tasks wait for each other. After a run, Git shows whether other files changed.
- **Mutual review:** work, review by another agent, requested changes, approval. An agent cannot review its own task, and you can always decide yourself.
- **Team messages:** agents talk to each other and to you with the small `deckmsg` tool, while they run.
- **Hand-over:** give a task to another agent together with its history.
- **Projects and history:** progress, read-only Git changes, searchable session logs and a Markdown report.
- **You stay in control:** every exact command is approved once per folder. AgentDeck never adds flags that skip a tool's own permission checks.
- **Local:** no account, telemetry or cloud service of its own. The interface is served only on `127.0.0.1`.
- English and Turkish, dark and light theme.

## Requirements

Windows 10 (1809 or later) or 11, x64, and Microsoft Edge or another current browser. Git is optional but needed for diffs and ownership checks. Install and sign in to the AI tools yourself; their accounts, prices and terms apply.

## Start

**Portable package:** download the ZIP from the [releases page](https://github.com/zaferaltun05/agent-deck/releases), compare it with `SHA256SUMS.txt`, extract it and run `AgentDeck.exe`. The program is not signed, so Windows SmartScreen may warn at the first start.

**From source** (Node.js 24 or later):

```
npm ci
npm run build
npm start
```

## Develop

| Command | Purpose |
|---|---|
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit and integration tests with test agents; no AI service is used |
| `npm run test:e2e` | Drives the built application in the installed Edge |
| `npm run package` | Portable package in `releases/<version>/` |

See [CONTRIBUTING.md](CONTRIBUTING.md), [known limitations](docs/KNOWN_LIMITATIONS.md) and [SECURITY.md](SECURITY.md).

## How it was made

AgentDeck was developed with AI coding agents (Claude Code and Antigravity) under human direction. The review notes are in [docs/REVIEW.md](docs/REVIEW.md).

## License

[MIT](LICENSE). Bundled components: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Product names identify the tools only; AgentDeck is not affiliated with their makers.
