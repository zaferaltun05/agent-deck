// Bundles the server and the interface into dist/.
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";

const root = join(import.meta.dirname, "..");
const out = join(root, "dist");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "ui"), { recursive: true });
const shared = { bundle: true, minify: false, logLevel: "warning", absWorkingDir: root };
await Promise.all([
  build({
    ...shared, entryPoints: { server: "src/server/main.ts", guard: "src/server/guard.ts" }, outdir: out, platform: "node", target: "node24", format: "esm",
    external: ["node-pty"], define: { __VERSION__: JSON.stringify(version) },
    // ws is a CommonJS package and calls require().
    banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  }),
  build({ ...shared, minify: true, entryPoints: { app: "src/ui/main.tsx" }, outdir: join(out, "ui"), platform: "browser", target: "es2022", format: "esm", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' } }),
]);
cpSync(join(root, "src/ui/index.html"), join(out, "ui/index.html"));
cpSync(join(root, "assets/logo.svg"), join(out, "ui/logo.svg"));
cpSync(join(root, "bin"), join(out, "bin"), { recursive: true });
console.log(`Built AgentDeck ${version}`);
