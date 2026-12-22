import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Deck } from "./deck.ts";
import { startWebServer } from "./http.ts";

declare const __VERSION__: string;

const HELP = `AgentDeck ${__VERSION__}
Usage: node dist/server.js [options]
  --data <folder>  Data folder (default: %LOCALAPPDATA%\\AgentDeck)
  --port <number>  Port on 127.0.0.1 (default: chosen by the system)
  --no-open        Print the address instead of opening a window; never exit when idle
  --version        Print the version`;

const IDLE_EXIT = 60_000;

const { values } = parseArgs({
  options: {
    data: { type: "string" }, port: { type: "string", default: "0" }, "no-open": { type: "boolean", default: false },
    version: { type: "boolean", default: false }, help: { type: "boolean", default: false },
  },
});

if (values.help) console.log(HELP);
else if (values.version) console.log(__VERSION__);
else {
  try {
    await main();
  } catch (error) {
    // Without a console this file is the only way to learn why the start failed.
    console.error(error);
    const base = values.data ?? join(process.env.LOCALAPPDATA ?? tmpdir(), "AgentDeck");
    try {
      mkdirSync(base, { recursive: true });
      writeFileSync(join(base, "error.log"), `${new Date().toISOString()} ${(error as Error).stack}\n`);
    } catch { /* the folder itself may be the problem */ }
    process.exit(1);
  }
}

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const base = process.env.LOCALAPPDATA;
  if (!values.data && !base) throw new Error("LOCALAPPDATA is not set; use --data.");
  const dataDir = resolve(values.data ?? join(base!, "AgentDeck"));
  mkdirSync(dataDir, { recursive: true });
  const runtimeFile = join(dataDir, "runtime.json");
  const show = (url: string) => (values["no-open"] ? console.log(url) : openWindow(url));

  // A second start shows the window of the first one.
  const running = await askRunning(runtimeFile);
  if (running) return show(running);

  const deck = new Deck({ dataDir, guardFile: join(here, "guard.js"), binDir: join(here, "bin"), version: __VERSION__ });
  let ending = false;
  const quit = async () => {
    if (ending) return;
    ending = true;
    rmSync(runtimeFile, { force: true });
    await deck.close();
    await web.close();
    process.exit(0);
  };
  const web = await startWebServer(deck, { port: Number(values.port), uiDir: join(here, "ui"), quit: () => void quit() });
  writeFileSync(runtimeFile, JSON.stringify({ port: web.port, secret: web.launchSecret }));
  for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"] as const) process.on(signal, () => void quit());

  if (!values["no-open"]) {
    // Closing the window keeps running agents alive; without agents AgentDeck ends by itself.
    let idleSince = Date.now();
    setInterval(() => {
      if (web.clients > 0 || deck.busy) idleSince = Date.now();
      else if (Date.now() - idleSince > IDLE_EXIT) void quit();
    }, 5000).unref();
  }
  show(web.launchUrl());
}

async function askRunning(runtimeFile: string): Promise<string | null> {
  try {
    const { port, secret } = JSON.parse(readFileSync(runtimeFile, "utf8"));
    const response = await fetch(`http://127.0.0.1:${Number(port)}/api/launch`, {
      method: "POST", headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(2000),
    });
    return response.ok ? (await response.json()).url : null;
  } catch {
    return null; // not running, or the file is left over from a crash
  }
}

function openWindow(url: string): void {
  const edge = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter((folder) => folder !== undefined)
    .map((folder) => join(folder, "Microsoft\\Edge\\Application\\msedge.exe"))
    .find(existsSync);
  const [program, args] = edge
    ? [edge, [`--app=${url}`, "--window-size=1400,880"]]
    : [join(process.env.SystemRoot ?? "C:\\Windows", "System32\\rundll32.exe"), ["url.dll,FileProtocolHandler", url]];
  const child = spawn(program, args, { detached: true, stdio: "ignore" });
  child.on("error", (error) => console.error("Window:", error.message));
  child.unref();
}
