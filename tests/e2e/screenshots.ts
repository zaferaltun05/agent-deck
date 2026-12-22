// Takes the pictures in docs/screenshots with test agents. A temporary drive letter keeps personal paths out of them.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, until } from "../helpers.ts";
import { open } from "./harness.ts";

const root = join(import.meta.dirname, "../..");
const out = join(root, "docs/screenshots");
const drive = ["W:", "V:", "U:", "T:"].find((letter) => !existsSync(`${letter}\\`));
if (!drive) throw new Error("No free drive letter.");
const base = mkdtempSync(join(tmpdir(), "agentdeck-shots-"));
execFileSync("subst", [drive, base]);
const app = await open("unused");
const { page, call } = app;
try {
  const folder = `${drive}\\recipe-box`;
  mkdirSync(join(folder, "src"), { recursive: true });
  cpSync(join(root, "tests/fixtures/fake-agent.mjs"), `${drive}\\demo\\tests\\fixtures\\agent.mjs`);
  cpSync(join(root, "bin"), `${drive}\\demo\\bin`, { recursive: true });
  git(folder, "init", "-q", "-b", "main");
  writeFileSync(join(folder, "src/search.js"), "export function search(recipes, text) {\n  return recipes.filter((r) => r.title === text);\n}\n");
  git(folder, "add", ".");
  git(folder, "commit", "-q", "-m", "Add recipe search");
  for (const agent of (await call("GET", "/api/snapshot")).agents) if (agent.id !== "powershell") await call("DELETE", `/api/agents/${agent.id}`);
  for (const [id, name] of Object.entries({ ada: "Ada (test agent)", bora: "Bora (test agent)", cem: "Cem (test agent)" })) {
    await call("PUT", `/api/agents/${id}`, { name, command: process.execPath, interactiveArgs: ["-i"], taskArgs: [`${drive}\\demo\\tests\\fixtures\\agent.mjs`], promptMode: "stdin", envNames: [], enabled: true });
  }
  await call("PUT", "/api/settings", { guideSeen: true, maxSessions: 6 });
  const project = await call("POST", "/api/projects", { name: "Recipe Box", folder });
  await page.setViewportSize({ width: 1360, height: 820 });
  await page.reload();
  const nav = (index: number) => page.getByRole("navigation").getByRole("button").nth(index).click();
  const shot = async (name: string) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(out, `${name}.png`) });
  };
  const add = (title: string, agentId: string | null, reviewerId: string | null, paths: string[], prompt: string, dependsOn: string[] = []) =>
    call("POST", `/api/projects/${project.id}/tasks`, { title, prompt, agentId, reviewerId, paths, dependsOn, maxAttempts: 3 });

  const search = await add("Find recipes by part of the title", "ada", "bora", ["src"], "Search must also find a part of the title.\nFAKE: say Reading src/search.js\nFAKE: send bora Search is almost ready, please check upper and lower case.\nFAKE: write src/search.js export const search = (recipes, text) => recipes.filter((r) => r.title.toLowerCase().includes(text.toLowerCase()));\nFAKE: sleep 7000");
  await add("Write the user guide", "cem", null, ["docs"], "Describe search and import.\nFAKE: say Collecting features\nFAKE: write docs/guide.md # Recipe Box guide\nFAKE: sleep 7000");
  await add("Import recipes from a file", null, "ada", ["src/import.js"], "FAKE: write src/import.js export {};", [search.id]);
  await nav(1);
  await page.locator(".attention").first().click();
  await page.getByRole("dialog").waitFor();
  await shot("approval-dark-en");
  await page.keyboard.press("Escape");
  for (const [agent, kind] of [["ada", "task"], ["bora", "task"], ["cem", "task"], ["powershell", "terminal"]]) {
    const preview = await call("GET", `/api/agents/${agent}/preview?project=${project.id}&kind=${kind}`);
    await call("POST", `/api/agents/${agent}/approve`, { projectId: project.id, kind, hash: preview.hash });
  }
  await nav(0);
  await page.locator(".segmented button").nth(2).click();
  await call("PUT", `/api/projects/${project.id}/queue`, { on: true });
  await call("POST", `/api/projects/${project.id}/terminals`, { agentId: "powershell" });
  await page.locator(".pane").nth(2).waitFor();
  const shell = page.locator(".pane").filter({ hasText: "PowerShell" });
  await until(async () => (await shell.locator(".xterm-rows").innerText()).includes("PS "));
  await shell.locator(".xterm-screen").click();
  await page.keyboard.type("git log --oneline; dir src | select Name, Length", { delay: 15 });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  await shot("tower-dark-en");
  await call("PUT", "/api/settings", { language: "tr", theme: "light" });
  await shot("tower-light-tr");
  await nav(1);
  await until(async () => (await call("GET", "/api/snapshot")).tasks[0].status === "done", 25_000);
  await call("POST", `/api/projects/${project.id}/messages`, { to: "all", body: "İçe aktarma görevinde yalnızca JSON dosyalarını destekleyin." });
  await shot("tasks-light-tr");
  await nav(3);
  await page.getByRole("button", { name: /src\/search\.js/ }).click();
  await shot("changes-light-tr");
  await call("PUT", "/api/settings", { language: "en", theme: "dark" });
  await nav(2);
  await shot("messages-dark-en");
  await nav(4);
  await page.locator(".sessions button").filter({ hasText: "Ada" }).last().click();
  await shot("history-dark-en");
  console.log(app.problems);
} finally {
  await app.close();
  execFileSync("subst", [drive, "/D"]);
}
process.exit(0);
