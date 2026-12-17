import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, packageDir, vendor } from "./agent-model.ts";

const dirs: string[] = [];
const modDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-model-vendor-"));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});
const roots = async () => (await readdir(packageDir)).filter((n) => n.endsWith(".js")).sort();
const bun = (...args: string[]) => Bun.spawnSync(["bun", ...args], { cwd: join(import.meta.dir, "..") });

test("vendor writes the modules, manifest and manifest test, and leaves other mod files alone", async () => {
  const mod = await modDir();
  await writeFile(join(mod, "main.js"), "keep");
  await vendor(mod);
  expect(await readFile(join(mod, "main.js"), "utf8")).toBe("keep");
  const names = await roots();
  expect(names.length).toBeGreaterThan(0);
  const copied = (await readdir(join(mod, "agent-model"))).sort();
  expect(copied).toEqual([...names, "agent-model.json", "manifest.test.js"].sort());
  const manifest = JSON.parse(await readFile(join(mod, "agent-model", "agent-model.json"), "utf8"));
  expect(manifest.package).toBe("@herdr/agent-model");
  expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(manifest.source).toBeTruthy();
  expect(Object.keys(manifest.files).sort()).toEqual(names);
  expect(await check(mod)).toEqual([]);
});

test("vendor removes stale files and never copies test or types folders", async () => {
  const mod = await modDir();
  await mkdir(join(mod, "agent-model"), { recursive: true });
  await writeFile(join(mod, "agent-model", "gone.js"), "stale");
  await vendor(mod);
  const copied = await readdir(join(mod, "agent-model"));
  expect(copied).not.toContain("gone.js");
  expect(copied).not.toContain("test");
  expect(copied).not.toContain("types");
});

test("check and the manifest test fail naming an edited file, and pass on a fresh copy", async () => {
  const mod = await modDir();
  await vendor(mod);
  expect(bun("test", join(mod, "agent-model")).exitCode).toBe(0);
  expect(bun("scripts/agent-model.ts", "check", mod).exitCode).toBe(0);

  const target = join(mod, "agent-model", "docs.js");
  await writeFile(target, (await readFile(target, "utf8")) + "\n// edited\n");

  const problems = await check(mod);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("docs.js");

  const cli = bun("scripts/agent-model.ts", "check", mod);
  expect(cli.exitCode).toBe(1);
  expect(cli.stderr.toString()).toContain("docs.js");

  const manifestTest = bun("test", join(mod, "agent-model"));
  expect(manifestTest.exitCode).not.toBe(0);
  expect(manifestTest.stderr.toString() + manifestTest.stdout.toString()).toContain("docs.js: edited");

  await vendor(mod);
  expect(await check(mod)).toEqual([]);
});

test("check reports a missing or extra file", async () => {
  const mod = await modDir();
  await vendor(mod);
  await rm(join(mod, "agent-model", "docs.js"));
  await writeFile(join(mod, "agent-model", "extra.js"), "x");
  const problems = (await check(mod)).join("\n");
  expect(problems).toContain("docs.js: missing");
  expect(problems).toContain("extra.js: not in");
});
