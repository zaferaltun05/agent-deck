# Test results

Run on 2026-12-23 by the developer, Windows 11 x64, Node.js 26.12.1. The independent review is in [REVIEW.md](REVIEW.md).

| Check | Command | Result |
|---|---|---|
| Unit and integration tests, clean clone | `npm ci`, `npm test` | 0.1.0: 52 of 52 passed. 0.1.1 (without `npm ci`, same packages): 57 of 57 passed |
| Types, clean clone | `npm run typecheck` | no errors |
| Known vulnerabilities | `npm audit` | 0 |
| Built application in Edge | `npm run test:e2e` | 11 of 11 steps passed; includes contrast (4.5:1) and layout at 1000×640 in both languages and themes |
| Key press to screen | `node tests/e2e/performance.ts` | median 33 ms (target < 50 ms) |
| 10 MB terminal output | same | 5.3 s including typing the command; longest pause of the page 10 ms |
| 8 idle sessions | same | server 0.00 % CPU over 8 s; agents and browser not included |
| Stop a process tree | integration test | under 3 s |
| Portable package | zip extracted to an empty folder with a non-ASCII name, PATH without Node.js | starts, second start works, terminal runs, no own process left after quitting. 0.1.1: all 11 end-to-end steps also passed with the server and Node.js of the package |

Not tested: see [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).
