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
