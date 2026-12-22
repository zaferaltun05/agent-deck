// Measures the targets of docs/PROJECT_SPEC.md with the built application. Prints numbers; takes about 40 seconds.
import { cpus } from "node:os";
import { execFileSync } from "node:child_process";
import { until } from "../helpers.ts";
import { open, useFakeAgents } from "./harness.ts";

const app = await open("performance");
const { page, call } = app;
try {
  await useFakeAgents(app, { ada: "Ada" });
  await call("PUT", "/api/settings", { maxSessions: 8, guideSeen: true });
  const project = await call("POST", "/api/projects", { name: "performance", folder: app.folder });
  const preview = await call("GET", `/api/agents/ada/preview?project=${project.id}&kind=terminal`);
  await call("POST", "/api/agents/ada/approve", { projectId: project.id, kind: "terminal", hash: preview.hash });
  const start = async () => (await call("POST", `/api/projects/${project.id}/terminals`, { agentId: "ada" })).id as string;
  await start();
  await page.keyboard.press("Escape");
  const screen = () => page.locator(".xterm-rows").first().innerText();
  await until(async () => (await screen()).includes(">"));
  await page.locator(".xterm-screen").first().click();

  // Key press until the character is on the screen, measured inside the page.
  const echo = page.evaluate(() => new Promise<number[]>((resolve) => {
    const times: number[] = [];
    let pressed = 0;
    addEventListener("keydown", () => (pressed = performance.now()), true);
    new MutationObserver(() => {
      if (pressed === 0) return;
      times.push(performance.now() - pressed);
      pressed = 0;
      if (times.length === 20) resolve(times);
    }).observe(document.querySelector(".xterm-rows")!, { childList: true, subtree: true, characterData: true });
  }));
  for (let i = 0; i < 25; i++) await page.keyboard.type("1", { delay: 80 });
  const times = (await echo).sort((a, b) => a - b);
  console.log(`key to screen: median ${times[10]!.toFixed(0)} ms, slowest ${times[19]!.toFixed(0)} ms`);
  await page.keyboard.press("Control+C");

  // 10 MB of output; the longest time the page did not answer.
  await page.evaluate(() => {
    const state = ((window as any).lag = { worst: 0 });
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      state.worst = Math.max(state.worst, now - last - 20);
      last = now;
    }, 20);
  });
  const begin = Date.now();
  await page.keyboard.type("for(let i=0;i<100000;i++)process.stdout.write('x'.repeat(99)+'\\n');console.log('finished'+1)", { delay: 6 });
  await page.keyboard.press("Enter");
  await until(async () => (await screen()).includes("finished1"), 40_000);
  console.log(`10 MB of output: ${((Date.now() - begin) / 1000).toFixed(1)} s, longest pause of the page ${(await page.evaluate(() => (window as any).lag.worst)).toFixed(0)} ms`);

  for (let i = 0; i < 7; i++) await start();
  await page.waitForTimeout(3000);
  const cpu = () => Number(execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${app.server.pid}).TotalProcessorTime.TotalMilliseconds`], { encoding: "utf8" }).trim().replace(",", "."));
  const before = cpu();
  const from = Date.now();
  await page.waitForTimeout(8000);
  console.log(`8 idle sessions: AgentDeck server uses ${(((cpu() - before) / (Date.now() - from) / cpus().length) * 100).toFixed(2)} % of the processor`);
} finally {
  await app.close();
}
process.exit(0);
