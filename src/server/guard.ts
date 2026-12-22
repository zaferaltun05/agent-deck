import { execFile } from "node:child_process";
import { createInterface } from "node:readline";

/**
 * Small helper process. It knows the running agents and ends them when AgentDeck
 * itself disappears (crash or forced end), which closes this process's standard input.
 */
const running = new Set<string>();
const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const pid = line.slice(1);
  if (!/^\d+$/.test(pid)) return;
  if (line.startsWith("+")) running.add(pid);
  else running.delete(pid);
});
lines.on("close", () => {
  for (const pid of running) execFile("taskkill", ["/PID", pid, "/T", "/F"], { windowsHide: true }, () => {});
});
