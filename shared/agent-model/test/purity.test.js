import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The modules run unchanged in QuickJS mods (no `herdr`, `gpui-kit`, `fs`, node
// built-ins) and in the browser, so they may import only their siblings.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const modules = readdirSync(root).filter((f) => f.endsWith(".js")).sort();

/** Every specifier a module imports or re-exports, or loads with import(). */
export function specifiers(source) {
  const out = [];
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const m of stripped.matchAll(/\b(?:import|export)\b[^;'"`]*?\bfrom\s*["']([^"']+)["']/g)) out.push(m[1]);
  for (const m of stripped.matchAll(/\bimport\s*["']([^"']+)["']/g)) out.push(m[1]);
  for (const m of stripped.matchAll(/\bimport\s*\(\s*([^)]*)\)/g)) out.push(m[1].trim());
  for (const m of stripped.matchAll(/\brequire\s*\(\s*([^)]*)\)/g)) out.push(m[1].trim());
  return out;
}

/** Offending specifiers: anything but `./<module>.js` of an existing sibling. */
export function violations(source, siblings) {
  return specifiers(source).filter((s) => !(/^\.\/[a-z0-9-]+\.js$/.test(s) && siblings.includes(s.slice(2))));
}

// Not in the QuickJS mod runtime, or newer than ES2022.
const BANNED = [
  /\b(?:process|Buffer|require|module|__dirname|__filename|window|document|navigator|localStorage|fetch|crypto|TextEncoder|TextDecoder|structuredClone|setImmediate|queueMicrotask)\b(?!\s*:)/,
  /\.(?:findLast|findLastIndex|toSorted|toReversed|toSpliced|with|groupBy)\s*\(/,
  /\bObject\.groupBy\b|\bPromise\.withResolvers\b|\bArray\.fromAsync\b/,
];
export function bannedApis(code) {
  const noStrings = code.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
  return BANNED.map((re) => noStrings.match(re)).filter(Boolean).map((m) => m[0]);
}

describe("purity", () => {
  test("there are modules to scan", () => {
    expect(modules.length).toBeGreaterThan(0);
  });

  for (const file of modules) {
    test(`${file} imports only sibling modules`, () => {
      expect(violations(readFileSync(join(root, file), "utf8"), modules)).toEqual([]);
    });

    test(`${file} imports with no globals beyond ES2022`, async () => {
      const code = readFileSync(join(root, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(bannedApis(code)).toEqual([]);
      expect(typeof (await import(join(root, file)))).toBe("object");
    });
  }

  test("the scan rejects forbidden specifiers", () => {
    for (const bad of [
      'import { x } from "herdr";',
      'import k from "gpui-kit";',
      'import { readFile } from "fs/promises";',
      'import fs from "node:fs";',
      'import { y } from "../other.js";',
      'import { y } from "./missing.js";',
      'import { y } from "./sub/a.js";',
      'export * from "herdr";',
      'import "herdr";',
      'const m = await import("herdr");',
      'const f = require("fs");',
    ]) {
      expect(violations(bad, ["a.js"]).length).toBe(1);
    }
    expect(bannedApis("const a = xs.findLast(f);").length).toBe(1);
    expect(bannedApis("const a = structuredClone(x);").length).toBe(1);
    expect(bannedApis('const a = "process" + xs.at(-1);')).toEqual([]);
    expect(violations('import { y } from "./a.js";\nexport { z } from "./a.js";', ["a.js"])).toEqual([]);
  });
});
