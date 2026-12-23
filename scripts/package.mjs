// Builds the portable Windows x64 package in releases/<version>/.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("The package can only be built on Windows x64.");
const root = join(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const name = `AgentDeck-${version}-win-x64`;
const release = join(root, "releases", version);
const stage = join(release, name);
const windows = process.env.SystemRoot ?? "C:\\Windows";

await import("./build.mjs");
rmSync(release, { recursive: true, force: true });
mkdirSync(join(stage, "runtime"), { recursive: true });
cpSync(join(root, "dist"), join(stage, "app"), { recursive: true });
writeFileSync(join(stage, "app/package.json"), JSON.stringify({ name: "agent-deck", version, type: "module", private: true }));

// Only the ConPTY part of node-pty is used.
const pty = join(root, "node_modules/node-pty");
const target = join(stage, "app/node_modules/node-pty");
mkdirSync(join(target, "prebuilds/win32-x64"), { recursive: true });
for (const file of ["package.json", "LICENSE", "prebuilds/win32-x64/conpty.node", "prebuilds/win32-x64/conpty_console_list.node"]) copyFileSync(join(pty, file), join(target, file));
cpSync(join(pty, "lib"), join(target, "lib"), { recursive: true, filter: (path) => !/\.(test\.js|map)$/.test(path) });

copyFileSync(process.execPath, join(stage, "runtime/node.exe"));
execFileSync(join(windows, "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), [
  "/nologo", "/target:winexe", "/optimize+", "/codepage:65001", `/win32icon:${join(root, "assets/icon.ico")}`, "/r:System.Windows.Forms.dll",
  `/out:${join(stage, "AgentDeck.exe")}`, join(root, "launcher/AgentDeck.cs"),
], { stdio: "inherit" });
// Everything that the README links to.
for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md", "README.md", "README.tr.md", "CHANGELOG.md", "CONTRIBUTING.md", "SECURITY.md", "assets/logo.svg"]) cpSync(join(root, file), join(stage, file));
for (const folder of ["licenses", "docs"]) cpSync(join(root, folder), join(stage, folder), { recursive: true });

const zip = join(release, `${name}.zip`);
execFileSync(join(windows, "System32/tar.exe"), ["-a", "-c", "-f", zip, "-C", release, name], { stdio: "inherit" });
rmSync(stage, { recursive: true, force: true });
const hash = createHash("sha256").update(readFileSync(zip)).digest("hex");
writeFileSync(join(release, "SHA256SUMS.txt"), `${hash}  ${name}.zip\n`);
console.log(`${zip}\n${(statSync(zip).size / 1024 / 1024).toFixed(1)} MB  sha256 ${hash}`);
