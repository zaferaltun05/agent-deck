# Dependencies

Versions are pinned exactly. Licences: see [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## Runtime
| Package | Version |
|---|---|
| @xterm/addon-fit | 0.11.0 |
| @xterm/addon-search | 0.16.0 |
| @xterm/xterm | 6.0.0 |
| node-pty | 1.1.0 |
| react | 19.3.1 |
| react-dom | 19.3.1 |
| ws | 8.23.4 |

- **node-pty** connects to ConPTY; Node.js cannot do that itself. **ws** serves the WebSocket. **xterm.js** is the terminal display. **React** renders the interface.
- SQLite comes with Node.js (`node:sqlite`), so there is no separate database package.

## Development
| Package | Version |
|---|---|
| @types/node | 26.6.12 |
| @types/react | 19.3.4 |
| @types/react-dom | 19.3.0 |
| @types/ws | 8.18.2 |
| esbuild | 0.28.2 |
| playwright-core | 1.66.1 |
| typescript | 7.1.2 |

Not shipped: the agent tools, Git, Microsoft Edge.
