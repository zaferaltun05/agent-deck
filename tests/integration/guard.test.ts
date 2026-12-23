import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { until } from "../helpers.ts";

/** An environment in which another program named taskkill.exe comes first in PATH. It ends nothing. */
function withFalseTaskkill(dir: string): NodeJS.ProcessEnv {
  copyFileSync(join(process.env.SystemRoot!, "System32", "whoami.exe"), join(dir, "taskkill.exe"));
  const env = { ...process.env };
  const name = Object.keys(env).find((key) => key.toUpperCase() === "PATH")!;
  env[name] = dir + delimiter + env[name];
  return env;
}

for (const way of ["killed", "stopping them"]) test(`agents end with AgentDeck ${way}, whatever taskkill is in PATH`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "agentdeck-guard-"));
  const src = join(import.meta.dirname, "../../src");
  const host = join(dir, "host.mjs");
  writeFileSync(host, `
    import { SessionManager } from ${JSON.stringify(pathToFileURL(join(src, "server/sessions.ts")).href)};
    const manager = new SessionManager(${JSON.stringify(join(src, "server/guard.ts"))});
    for (const [id, stdin] of [["a", null], ["b", ""]]) manager.start({ id, launch: { file: process.execPath, args: '-e "setInterval(()=>{},1e3)"' }, cwd: ${JSON.stringify(dir)}, env: process.env, stdin, typed: null, logFile: ${JSON.stringify(dir)} + "/" + id, logLimit: 1e6 });
    setTimeout(() => console.log(JSON.stringify([manager.pid("a"), manager.pid("b")])), 800);
    process.stdin.once("data", () => manager.stopAll());
  `);
  const child = spawn(process.execPath, [host], { stdio: ["pipe", "pipe", "inherit"], env: withFalseTaskkill(dir) });
  const pids: number[] = JSON.parse(await new Promise((resolve) => child.stdout.once("data", (data) => resolve(String(data)))));
  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  assert.ok(pids.length === 2 && pids.every(alive));
  if (way === "killed") child.kill("SIGKILL");
  else child.stdin.write("stop\n");
  try {
    // Below the three seconds after which a stop gives up waiting.
    await until(() => !pids.some(alive), way === "killed" ? 5000 : 2500, "agents end");
  } finally {
    child.kill("SIGKILL");
    for (const pid of pids.filter(alive)) process.kill(pid);
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("the guard itself does not use a taskkill from PATH", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agentdeck-guard-"));
  const agent = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  const ended = new Promise((resolve) => agent.once("exit", resolve));
  const guard = spawn(process.execPath, [join(import.meta.dirname, "../../src/server/guard.ts")], { stdio: ["pipe", "ignore", "inherit"], env: withFalseTaskkill(dir) });
  guard.stdin.end(`+${agent.pid}\n`);
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("The agent is still running")), 5000)));
    await Promise.race([ended, late]);
  } finally {
    clearTimeout(timer);
    agent.kill();
    guard.kill();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
