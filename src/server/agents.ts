import { statSync } from "node:fs";
import { delimiter, extname, isAbsolute, join } from "node:path";
import type { Agent } from "../shared/types.ts";

/**
 * Starting points for well-known tools. No entry contains a flag that lowers a tool's own
 * permission checks; what an agent may do is decided by the user in that tool.
 */
export const DEFAULT_AGENTS: Agent[] = [
  { id: "claude", name: "Claude Code", command: "claude", interactiveArgs: [], taskArgs: ["-p"], promptMode: "stdin", envNames: [], enabled: true },
  { id: "codex", name: "Codex CLI", command: "codex", interactiveArgs: [], taskArgs: ["exec", "-"], promptMode: "stdin", envNames: [], enabled: true },
  { id: "antigravity", name: "Antigravity CLI", command: "agy", interactiveArgs: [], taskArgs: ["-p", "{prompt}"], promptMode: "argument", envNames: [], enabled: true },
  { id: "aider", name: "Aider", command: "aider", interactiveArgs: [], taskArgs: ["--message-file", "{promptFile}"], promptMode: "file", envNames: [], enabled: true },
  { id: "ollama", name: "Ollama", command: "ollama", interactiveArgs: ["run", "llama3.2"], taskArgs: ["run", "llama3.2"], promptMode: "stdin", envNames: [], enabled: false },
  { id: "powershell", name: "PowerShell", command: "powershell", interactiveArgs: ["-NoLogo"], taskArgs: ["-NoLogo"], promptMode: "type", envNames: [], enabled: false },
];

/**
 * Finds a program the way Windows does, except that the current folder is never searched:
 * a file in a project must not be able to replace an agent.
 */
export function resolveProgram(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const extensions = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").map((ext) => ext.toLowerCase()).filter((ext) => /^\.(com|exe|bat|cmd)$/.test(ext));
  const variants = (base: string) => (extensions.includes(extname(base).toLowerCase()) ? [base] : extensions.map((ext) => base + ext));
  if (/[\\/]/.test(command)) return isAbsolute(command) ? firstFile(variants(command)) : null;
  const path = env.PATH ?? env.Path ?? "";
  for (const entry of path.split(delimiter)) {
    const folder = entry.trim().replace(/^"|"$/g, "");
    if (folder === "" || !isAbsolute(folder)) continue;
    const found = firstFile(variants(join(folder, command)));
    if (found) return found;
  }
  return null;
}

function firstFile(candidates: string[]): string | null {
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch { /* not here */ }
  }
  return null;
}
