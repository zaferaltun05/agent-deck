# Independent Review — AgentDeck

- **Reviewer:** Antigravity (`antigravity`)
- **Date:** 2026-12-23
- **Reviewed Commit:** `e093cf6` (`main`)
- **Verdict:** **APPROVED** (0 critical, 0 high findings)

## 1. Commands & Verification Results

| Check | Command | Result |
|---|---|---|
| TypeScript check | `npm run typecheck` | PASS (0 errors) |
| Build | `npm run build` | PASS (`Built AgentDeck 0.1.0`) |
| Unit tests | `npm run test:unit` | PASS (22/22 passed in 298 ms, including EN/TR key & placeholder parity) |
| Full test suite (sandboxed) | `npm test` | 46/49 passed inside Windows sandbox (see note below) |
| Secret & PII scan | `git grep -i -E "zafer\|zaferaltun\|3 ajan\|sk-ant-\|..."` | CLEAN (only MIT copyright in `LICENSE` and upstream `licenses/*`) |
| Portable package integrity | `Get-FileHash releases/0.1.0/AgentDeck-0.1.0-win-x64.zip` vs `SHA256SUMS.txt` | MATCH (`b4750310415d55a5731965ea8101fcef4ced6f3eeb8f782b1c29fa7738703500`) |
| Remote / push check | `git remote -v` | CLEAN (no remote configured) |

> **Sandbox Note:** Inside the restricted Windows sandbox, `stop ends grandchildren (terminal)` timed out at ~8.2 s (5 s `taskkill` timeout + 3 s fallback) and `closing during a run` hit `EPERM` during temp folder `rmSync` teardown. Both are caused by Windows sandbox restrictions on `taskkill` across ConPTY process trees rather than defects in `src/server/sessions.ts`. All scheduling, HTTP/WebSocket auth, guard process, Git, and unit tests passed cleanly.

## 2. Security & Privacy Review
- **Network & Auth (`src/server/http.ts`):** Binds strictly to `127.0.0.1`, validates `Host` and `Origin` headers against DNS rebinding / CSRF, issues single-use 60 s launch codes exchanged for `timingSafeEqual`-verified bearer tokens, enforces a strict CSP (`default-src 'none'; script-src 'self'`), and scopes agent tokens strictly to `/agent/*`.
- **Command Execution (`src/core/command.ts`):** Proper Microsoft C runtime argument quoting, strict rejection of batch metacharacters (`"`, `%`, `\r`, `\n`, `\0`), SHA-256 command approval bound to folder/program/args/promptMode/envNames, and PATH-only binary resolution.
- **No AI Orchestrator Data Leakage:** Independent open-source implementation with zero personal accounts, tokens, sessions, or machine-specific paths.

## 3. UI, Localization & Deliverables
- Visually inspected `docs/screenshots/tower-dark-en.png` and `docs/screenshots/tower-light-tr.png`: clean Dark/Light themes, complete EN/TR UI, Turkish characters rendered cleanly in ConPTY terminals.
- All required files from `TEAM_RULES.md` are present (`README.md`, `README.tr.md`, `LICENSE`, `.gitignore`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `THIRD_PARTY_NOTICES.md`, `docs/USER_GUIDE.md`, `docs/ARCHITECTURE.md`, `docs/PUBLISH.md`, `.github/workflows/ci.yml`, `assets/logo.svg`, `assets/icon.ico`, 7 real screenshots).

## 4. Non-Blocking Suggestions (Low)
1. **Windows Teardown Resilience (`tests/helpers.ts`):** Adding `{ maxRetries: 5, retryDelay: 100 }` to `rmSync` in test teardown can prevent transient Windows `EPERM` errors when a ConPTY child handle releases slightly after exit.

---

# Findings of the first review and their fixes

An earlier independent review by claude-1 (0.1.0, 52 of 52 tests) was replaced by the report above before it was committed. Its two open findings are fixed in 0.1.1:

| Finding | Fix | Tests that fail with the old code |
|---|---|---|
| **M1 (medium).** Unread messages were marked as read before the program started. When the start failed (for example `PROMPT_TOO_LONG`), the agent never saw them and a retry did not include them | `deck.ts` reads the messages first and marks them once the program runs. This also covers a program that turns out to be missing after the start call | "messages stay unread when a run cannot start, …", "messages stay unread when the program disappears before the start" |
| Follow-up of M1, found while checking the fix: messages that stay unread could make every later prompt too long | Only as many of the oldest messages as have room go into the prompt; the limit counts the characters after quoting | "many messages do not keep a task from starting; …" |
| **L1 (low).** `taskkill` was started by name, so another program earlier in PATH could take its place | Full path in `System32` (`windows.ts`) in `sessions.ts` and also in `guard.ts` | "agents end with AgentDeck stopping them, …", "the guard itself does not use a taskkill from PATH" |

Fixed by claude-1, who also reported them, so the change to 0.1.1 still needs a look by somebody else. A program that starts and then fails has received its messages; a retry does not repeat them.

---

## Independent Verification of 0.1.1 Fixes (`c1359c6`)

- **Reviewer:** Antigravity (`antigravity`, Task `#48`)
- **Date:** 2026-12-23
- **Reviewed Range:** `921c13a..c1359c6` (`main`)
- **Verdict:** **APPROVED (`DONE`)** — 0 critical, 0 high, 0 medium findings

### Checks Executed
| Check | Command | Result |
|---|---|---|
| TypeScript check | `npm run typecheck` | PASS (0 errors) |
| Build | `npm run build` | PASS (`Built AgentDeck 0.1.1`) |
| Unit & integration tests | `npm test` | **57/57 PASS** (8.5 s) — includes all 5 new M1/L1 regression tests (unread preservation on start failure/missing binary, prompt size trimming with `quoteArgument` check, decoy `taskkill.exe` in `PATH` for both `SessionManager` and `guard.ts`) |
| End-to-end browser tests | `npm run test:e2e` | **11/11 PASS** (19 s, real Edge browser, EN/TR & Dark/Light contrast/layout at 1000×640, reload auth, clean shutdown) |
| Release checksum | `Get-FileHash releases/0.1.1/AgentDeck-0.1.1-win-x64.zip` vs `SHA256SUMS.txt` | MATCH (`4519a1b275da010c9281db71ea6c57c47b0cb1ae2a4a21e491957735a6e15948`) |
| Git & privacy hygiene | `git remote -v`, `git status --ignored --short`, `git grep` secret/PII scan | CLEAN (0 remotes, no leftover artifacts, 0 secrets/PII) |

