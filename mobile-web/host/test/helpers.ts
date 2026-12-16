import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { FakeCore } from "../../app/src/demo/fake-core";
import type { DemoMachine } from "../../app/src/demo/fake-core";
import { CORE_MIN_VERSION } from "../../app/src/core";
import type { CommandRunner, RunResult } from "../src/runner.ts";

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A fresh empty folder under the OS temp dir; short name, because unix socket paths are short. */
export function tmpDir(prefix = "hm-"): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  made.push(d);
  return d;
}

/** A state home that does not exist yet (the host creates it with mode 700). */
export const tmpHome = (): string => join(tmpDir(), "home");

export function emptyMachine(version: string = CORE_MIN_VERSION): DemoMachine {
  return { version, terminals: [], spaces: [], installed: [] };
}

export const fakeCore = (version?: string): FakeCore => new FakeCore(emptyMachine(version));

/** A built app: index.html, hashed assets, a service worker, manifest, icons. */
export function makeDist(): string {
  const d = tmpDir("dist-");
  mkdirSync(join(d, "assets"));
  const files: Record<string, string> = {
    "index.html": "<!doctype html><title>app</title>",
    "sw.js": "// sw",
    "manifest.webmanifest": "{}",
    "icon.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
    "icon-192.png": "png",
    "assets/index-abc123.js": "console.log(1)",
    "assets/index-abc123.css": "a{}",
    "assets/font-abc123.woff2": "woff",
  };
  for (const [n, c] of Object.entries(files)) writeFileSync(join(d, n), c);
  return d;
}

/** A command runner answering from a table keyed by "cmd arg arg"; anything else is ENOENT. */
export function fakeRunner(table: Record<string, Partial<RunResult> | string>): CommandRunner & { calls: string[] } {
  const calls: string[] = [];
  const run = (async (cmd: string, args: string[]) => {
    const key = [cmd, ...args].join(" ");
    calls.push(key);
    const hit = Object.entries(table).find(([k]) => key === k || key.endsWith(` ${k}`) || cmd.endsWith(`/${k}`) && key.endsWith(k));
    if (!hit) return { code: null, stdout: "", stderr: "", error: "ENOENT" };
    const v = hit[1];
    return typeof v === "string" ? { code: 0, stdout: v, stderr: "" } : { code: 0, stdout: "", stderr: "", ...v };
  }) as CommandRunner & { calls: string[] };
  run.calls = calls;
  return run;
}
