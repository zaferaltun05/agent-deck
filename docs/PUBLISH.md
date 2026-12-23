# Publishing notes

Published at <https://github.com/zaferaltun05/agent-deck>. First release: [v0.1.1](https://github.com/zaferaltun05/agent-deck/releases/tag/v0.1.1).

- **Repository name:** `agent-deck`
- **Description:** Local control tower for command-line AI agents: live terminals, task queue, file ownership and mutual review. Windows.
- **Topics:** `ai-agents`, `cli`, `terminal`, `task-queue`, `developer-tools`, `typescript`, `nodejs`, `react`, `xterm`, `windows`, `local-first`
- **Technologies:** TypeScript, Node.js, React, xterm.js, ConPTY (node-pty), SQLite, WebSocket, Playwright

## Highlights
- Pure scheduling rules (dependencies, path conflicts, retries, review) separated from I/O
- Real terminals in the browser, with output batching and recovery for slow pages
- Security work: command approval by hash, safe quoting for batch files, single-use sign-in, token per agent session
- Integration tests with real processes, Git repositories and terminals

## Portfolio text
**EN:** AgentDeck coordinates several AI command-line tools on one Windows computer. It runs them in live terminals, assigns tasks with dependencies and file ownership, and lets agents review each other's work before a person approves it.

**TR:** AgentDeck, birden fazla yapay zekâ komut satırı aracını tek bir Windows bilgisayarında koordine eder. Araçları canlı terminallerde çalıştırır, bağımlılık ve yol sahipliğiyle görev dağıtır, ajanların işini insan onayından önce birbirine denetletir.

## Job application summary
**EN:** Built a local multi-agent orchestration tool in TypeScript and Node.js: process and terminal control on Windows, a tested scheduling core, a token-protected local API and a bilingual React interface.

**TR:** TypeScript ve Node.js ile yerel bir çoklu ajan yönetim aracı geliştirildi: Windows'ta süreç ve terminal yönetimi, test edilmiş görev zamanlama çekirdeği, token korumalı yerel API ve iki dilli React arayüzü.
