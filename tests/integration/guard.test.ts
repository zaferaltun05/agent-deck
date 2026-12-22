import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { until } from "../helpers.ts";

test("agents end when AgentDeck itself is killed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agentdeck-guard-"));
  const src = join(import.meta.dirname, "../../src");
  const host = join(dir, "host.mjs");
  writeFileSync(host, `
    import { SessionManager } from ${JSON.stringify(pathToFileURL(join(src, "server/sessions.ts")).href)};
    const manager = new SessionManager(${JSON.stringify(join(src, "server/guard.ts"))});
    for (const [id, stdin] of [["a", null], ["b", ""]]) manager.start({ id, launch: { file: process.execPath, args: '-e "setInterval(()=>{},1e3)"' }, cwd: ${JSON.stringify(dir)}, env: process.env, stdin, typed: null, logFile: ${JSON.stringify(dir)} + "/" + id, logLimit: 1e6 });
    setTimeout(() => console.log(JSON.stringify([manager.pid("a"), manager.pid("b")])), 800);
  `);
  const child = spawn(process.execPath, [host], { stdio: ["ignore", "pipe", "inherit"] });
  const pids: number[] = JSON.parse(await new Promise((resolve) => child.stdout.once("data", (data) => resolve(String(data)))));
  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  assert.ok(pids.length === 2 && pids.every(alive));
  child.kill("SIGKILL");
  await until(() => !pids.some(alive), 5000, "agents end");
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
