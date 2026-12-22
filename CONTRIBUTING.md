# Contributing

1. Use Windows and Node.js 24 or later. Run `npm ci` and `npm run build`.
2. Keep decisions in `src/core` free of I/O and cover them with unit tests. Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first.
3. Tests use the script in `tests/fixtures`, never a paid or signed-in service.
4. Texts belong in `src/ui/i18n.ts`, always in both languages.
5. Do not add default agent flags that lower a tool's permission checks.
6. Before a pull request, run `npm run typecheck`, `npm test`, `npm run build` and `npm run test:e2e`.

A new dependency needs a reason and its licence in `docs/DEPENDENCIES.md` and `THIRD_PARTY_NOTICES.md`.
