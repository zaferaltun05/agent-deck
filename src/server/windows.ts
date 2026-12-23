import { join } from "node:path";

/** Full path of a Windows tool, so that a program of the same name earlier in PATH cannot take its place. */
export function systemTool(name: string): string {
  return join(process.env.SystemRoot ?? "C:\\Windows", "System32", name);
}
