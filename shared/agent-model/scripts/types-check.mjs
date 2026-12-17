// Emits the declarations to a temp folder and fails when they differ from the
// committed types/ (run `npm run types` and commit the result).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "agent-model-types-"));
const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
const list = (dir) => {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(".d.ts")).sort();
  } catch {
    return [];
  }
};
try {
  execFileSync(process.execPath, [tsc, "-p", join(root, "tsconfig.json"), "--outDir", tmp], { cwd: root, stdio: "inherit" });
  const want = list(tmp);
  const have = list(join(root, "types"));
  const bad = [];
  for (const f of new Set([...want, ...have])) {
    if (!want.includes(f)) bad.push(`${f}: committed but no longer generated`);
    else if (!have.includes(f)) bad.push(`${f}: generated but not committed`);
    else if (readFileSync(join(tmp, f), "utf8") !== readFileSync(join(root, "types", f), "utf8")) bad.push(`${f}: differs`);
  }
  if (bad.length) {
    console.error("types/ is out of date, run `npm run types` in shared/agent-model:\n  " + bad.join("\n  "));
    process.exit(1);
  }
  console.log(`types/ matches (${want.length} files)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
