// Drives the built application in the installed Edge. Run "npm run build" first.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { until } from "../helpers.ts";
import { open, useFakeAgents } from "./harness.ts";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const app = await open("örnek proje");
const { page, call } = app;
let failed = false;

async function step(name: string, action: () => Promise<void>): Promise<void> {
  const start = Date.now();
  try {
    await action();
    console.log(`ok    ${name} (${Date.now() - start} ms)`);
  } catch (error) {
    failed = true;
    console.log(`FAIL  ${name}\n${(error as Error).message}`, app.problems);
    if (shots) await page.screenshot({ path: join(shots, "failure.png") });
    throw error;
  }
}
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const nav = (name: string) => page.getByRole("navigation").getByRole("button", { name }).click();
const dialog = () => page.getByRole("dialog");
const terminalText = () => page.locator(".xterm-rows").first().innerText();

/** Contrast below WCAG AA and text that is cut off or outside the window. */
const inspect = () => page.evaluate(() => {
  const found: string[] = [];
  const parse = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.slice(0, 3).map((value) => (value / 255 <= 0.03928 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const scope = document.querySelector("dialog[open]") ?? document.body;
  for (const element of scope.querySelectorAll<HTMLElement>("*")) {
    if (element.closest(".xterm") || element.tagName === "OPTION" || (element as HTMLButtonElement).disabled || element.closest("label:has(:disabled)")) continue;
    const text = [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent!.trim()).join("");
    const box = element.getBoundingClientRect();
    if (!text || box.width === 0) continue;
    let parent: HTMLElement | null = element;
    let background = [0, 0, 0, 0];
    while (parent && (background[3] ?? 1) === 0) {
      background = parse(getComputedStyle(parent).backgroundColor);
      parent = parent.parentElement;
    }
    const [a, b] = [luminance(parse(getComputedStyle(element).color)), luminance(background)];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < 4.5) found.push(`contrast ${ratio.toFixed(2)}: ${text.slice(0, 40)}`);
    const style = getComputedStyle(element);
    if (element.scrollWidth > element.clientWidth + 1 && style.overflowX !== "visible" && !["auto", "scroll"].includes(style.overflowX) && style.textOverflow !== "ellipsis") found.push(`clipped: ${text.slice(0, 40)}`);
    if (box.right > innerWidth + 1) found.push(`outside: ${text.slice(0, 40)}`);
  }
  if (document.documentElement.scrollWidth > innerWidth) found.push("page scrolls sideways");
  return found;
});

try {
  await step("the guide leads to the first project", async () => {
    await dialog().getByRole("button", { name: "Add the first project" }).click();
    await dialog().getByLabel("Folder", { exact: true }).fill(app.dir);
    await dialog().getByRole("button", { name: "Choose folder" }).click();
    await dialog().getByRole("button", { name: "örnek proje" }).click();
    await dialog().getByRole("button", { name: "Use this folder" }).click();
    assert.equal(await dialog().getByLabel("Name", { exact: true }).inputValue(), "örnek proje");
    await dialog().getByRole("button", { name: "Save" }).click();
    await dialog().waitFor({ state: "hidden" });
    await useFakeAgents(app, { ada: "Ada (test agent)", bora: "Bora (test agent)" });
  });

  await step("an agent is added in the interface; a wrong one shows an error", async () => {
    await nav("Settings");
    await button("Add agent").click();
    await dialog().getByLabel("Name", { exact: true }).fill("Echo");
    await dialog().getByLabel(/^Short name/).fill("echo");
    await dialog().getByLabel(/^Program/).fill("no-such-program");
    await dialog().getByLabel(/^How the task text/).selectOption("argument");
    await dialog().getByRole("button", { name: "Save" }).click();
    await page.getByRole("alert").getByText("Check this field").waitFor();
    await dialog().getByLabel(/^Arguments for a task/).fill("{prompt}");
    await dialog().getByRole("button", { name: "Save" }).click();
    await page.getByText("no-such-program: not installed").waitFor();
  });

  await step("a terminal needs approval, then accepts typing, search, copy and F6", async () => {
    await nav("Tower");
    await page.getByLabel("Agent", { exact: true }).selectOption("ada");
    await button("Open terminal").click();
    await dialog().getByText("node.exe").waitFor();
    if (shots) await page.screenshot({ path: join(shots, "approval.png") });
    await dialog().getByRole("button", { name: "Approve command" }).click();
    await page.locator(".xterm-helper-textarea").waitFor({ state: "attached" });
    await until(async () => (await terminalText()).includes(">"));
    await page.locator(".xterm-screen").click();
    await page.keyboard.type("'Türkçe ğüşı ' + (40+2)", { delay: 25 });
    await page.keyboard.press("Enter");
    await until(async () => (await terminalText()).includes("Türkçe ğüşı 42"));
    await page.evaluate(() => navigator.clipboard.writeText("6*7000"));
    await page.keyboard.press("Control+V");
    await page.keyboard.press("Enter");
    await until(async () => (await terminalText()).includes("42000"));
    await page.keyboard.press("F6");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Search");
    await page.keyboard.press("Enter");
    await page.getByPlaceholder("Find in terminal").fill("42000");
    await page.keyboard.press("Enter");
    await page.locator(".xterm-screen").click();
    await page.keyboard.press("F6");
    await button("Search").click();
  });

  await step("tasks run in parallel, are reviewed and finish", async () => {
    await nav("Tasks");
    for (const [title, prompt, agent, reviewer, path] of [
      ["Write the greeting", "FAKE: strict\nFAKE: say <img src=x onerror=alert(1)>\nFAKE: send user Greeting is ready\nFAKE: write src/greeting.txt Merhaba\nFAKE: sleep 1500", "ada", "bora", "src"],
      ["Write the guide", "FAKE: write docs/guide.md Read me\nFAKE: write extra.txt outside\nFAKE: sleep 1500", "bora", "", "docs"],
    ]) {
      await button("New task").click();
      await dialog().getByLabel("Title").fill(title!);
      await dialog().getByLabel("What should be done?").fill(prompt!);
      await dialog().getByLabel("Agent", { exact: true }).selectOption(agent!);
      await dialog().getByLabel("Reviewer").selectOption(reviewer!);
      await dialog().getByLabel(/^Owned paths/).fill(path!);
      await dialog().getByRole("button", { name: "Save" }).click();
      await dialog().waitFor({ state: "hidden" });
    }
    for (const agent of ["Ada", "Bora"]) {
      await page.locator(".attention").filter({ hasText: agent }).click();
      await dialog().getByRole("button", { name: "Approve command" }).click();
      await dialog().waitFor({ state: "hidden" });
    }
    await button("Start queue").click();
    await until(async () => (await call("GET", "/api/snapshot")).sessions.filter((item: any) => item.status === "running" && item.kind === "work").length === 2);
    await nav("Tower");
    if (shots) await page.screenshot({ path: join(shots, "tower.png") });
    await nav("Tasks");
    await button(/^#1 Write the greeting/).filter({ hasText: "done" }).waitFor({ timeout: 20_000 });
    const second = button(/^#2 Write the guide/).filter({ hasText: "waits for your review" });
    await second.getByText("files outside the owned paths changed").waitFor();
    await second.click();
    if (shots) await page.screenshot({ path: join(shots, "task.png") });
    await dialog().getByText("extra.txt").last().waitFor();
    await dialog().getByRole("button", { name: "Approve", exact: true }).click();
    await page.keyboard.press("Escape");
    await page.getByText("2 of 2 tasks done").waitFor();
  });

  await step("a dependency cycle is refused with an explanation", async () => {
    await button("New task").click();
    await dialog().getByLabel("Title").fill("Third");
    await dialog().getByLabel("What should be done?").fill("FAKE: say x");
    await dialog().getByLabel(/^#1 /).check();
    await dialog().getByRole("button", { name: "Save" }).click();
    await dialog().waitFor({ state: "hidden" });
    await button("Pause queue").click();
    const [first, , third] = (await call("GET", "/api/snapshot")).tasks;
    await assert.rejects(call("PUT", `/api/tasks/${first.id}`, { ...first, dependsOn: [third.id] }), /DEPENDENCY_CYCLE/);
  });

  await step("messages from agents and from the user", async () => {
    await nav("Messages");
    await page.getByText("Greeting is ready").first().waitFor();
    await page.getByLabel("To", { exact: true }).selectOption("ada");
    await page.getByLabel("Message", { exact: true }).fill("Teşekkürler <b>x</b>");
    await button("Send").click();
    await page.locator(".message.mine").getByText("Teşekkürler <b>x</b>").waitFor();
  });

  await step("changes and diffs", async () => {
    await nav("Changes");
    await button(/src\/greeting\.txt/).click();
    await page.locator(".diff .plus").getByText("+Merhaba (fixed)").waitFor();
    if (shots) await page.screenshot({ path: join(shots, "changes.png") });
  });

  await step("history: search, replay and report", async () => {
    await nav("History");
    await page.getByLabel("Search in the output of all sessions").fill("ONERROR");
    await page.locator(".search").getByRole("button", { name: "Search" }).click();
    await page.getByText(/^\d+ lines found/).waitFor();
    await page.locator(".found button").first().click();
    await until(async () => (await terminalText()).includes("onerror=alert(1)"));
    assert.equal(await page.locator(".terminal img").count(), 0);
    const [download] = await Promise.all([page.waitForEvent("download"), button("Save report").click()]);
    const report = readFileSync(await download.path(), "utf8");
    assert.match(download.suggestedFilename(), /^agentdeck-örnek-proje-\d{4}-\d\d-\d\d\.md$/);
    assert.match(report, /2 of 3 tasks done/);
    assert.match(report, /src\/greeting\.txt/);
    if (shots) writeFileSync(join(shots, "report.md"), report);
  });

  await step("both languages and themes: contrast and layout at 1000×640", async () => {
    const problems: string[] = [];
    for (const language of ["en", "tr"]) for (const theme of ["dark", "light"]) {
      await call("PUT", "/api/settings", { language, theme });
      await page.locator(`html[lang=${language}][data-theme=${theme}]`).waitFor();
      for (let index = 0; index < 6; index++) {
        await page.getByRole("navigation").getByRole("button").nth(index).click();
        await page.waitForTimeout(120);
        for (const problem of await inspect()) problems.push(`${language} ${theme} view ${index}: ${problem}`);
        if (shots) await page.screenshot({ path: join(shots, `${language}-${theme}-${index}.png`) });
      }
      await page.getByRole("navigation").getByRole("button").nth(1).click();
      for (const open of [page.locator(".page-bar button.primary"), page.locator(".strip.task").first()]) {
        await open.click();
        for (const problem of await inspect()) problems.push(`${language} ${theme} dialog: ${problem}`);
        if (shots) await page.screenshot({ path: join(shots, `${language}-${theme}-dialog.png`) });
        await page.keyboard.press("Escape");
      }
    }
    assert.deepEqual([...new Set(problems)], []);
    await call("PUT", "/api/settings", { language: "en", theme: "dark" });
    await page.locator("html[lang=en]").waitFor();
  });

  await step("reload keeps the window signed in; another tab is not", async () => {
    await page.reload();
    await page.getByRole("navigation").waitFor();
    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.getByText("Open AgentDeck from its own shortcut").waitFor();
    await other.close();
  });

  await step("quitting ends the server and running programs", async () => {
    await nav("Tower");
    await page.locator(".xterm-screen").first().click();
    await page.keyboard.type("'pid=' + process.pid", { delay: 25 }); // Node's own REPL loses keys that arrive 1 ms apart;
    await page.keyboard.press("Enter");
    const pid = Number(await until(async () => /pid=(\d+)/.exec(await terminalText())?.[1]));
    process.kill(pid, 0);
    await nav("Settings");
    await button("Quit AgentDeck").click();
    await dialog().getByRole("button", { name: "Quit AgentDeck" }).click();
    await page.getByText("AgentDeck has ended").waitFor();
    await until(() => app.server.exitCode === 0);
    assert.throws(() => process.kill(pid, 0));
  });
  assert.deepEqual(app.problems, []);
  console.log("All steps passed.");
} catch (error) {
  if (!failed) console.log(error);
  failed = true;
} finally {
  await app.close();
}
process.exit(failed ? 1 : 0);
