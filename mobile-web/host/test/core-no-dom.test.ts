import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const CORE = join(import.meta.dirname, "../../app/src/core");
const DOM = ["window", "document", "localStorage", "sessionStorage", "navigator", "indexedDB", "location"];

/** Blanks out comments and string/template/regex-free literals, keeping length and newlines. */
export function stripNonCode(src: string): string {
  let out = "";
  let i = 0;
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  while (i < src.length) {
    const c = src[i]!;
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      const e = src.indexOf("\n", i);
      const end = e < 0 ? src.length : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === "/" && n === "*") {
      const e = src.indexOf("*/", i + 2);
      const end = e < 0 ? src.length : e + 2;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      out += blank(src.slice(i, j + 1));
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export interface Hit { line: number; text: string }

/** DOM globals used as bare identifiers or via `globalThis.` (not other member access like `x.location`). */
export function findDomUses(src: string): Hit[] {
  const code = stripNonCode(src);
  const names = DOM.join("|");
  const re = new RegExp(`(?<![\\w$.])(?:globalThis\\s*\\.\\s*)?(?:${names})(?![\\w$])`, "g");
  // bare identifiers must not follow a `.`; globalThis.X is matched as a whole.
  const re2 = new RegExp(`globalThis\\s*\\.\\s*(?:${names})(?![\\w$])`, "g");
  const hits: Hit[] = [];
  const seen = new Set<number>();
  for (const r of [re, re2]) {
    for (const m of code.matchAll(r)) {
      if (seen.has(m.index!)) continue;
      seen.add(m.index!);
      const line = code.slice(0, m.index).split("\n").length;
      hits.push({ line, text: src.split("\n")[line - 1]!.trim() });
    }
  }
  return hits;
}

// Explicit, injected uses: file -> exact line text (trimmed) allowed.
const ALLOWED: Record<string, string[]> = {
  // default argument of an injectable parameter, guarded by `doc` being undefined
  "reconnect.ts": ["export function documentVisibility(doc: Document | undefined = globalThis.document): VisibilitySource {"],
  // default of an injectable constructor parameter, null where absent
  "machines.ts": ["constructor(private storage: KeyValueStorage | null = (globalThis as any).localStorage ?? null, private key = STORE_KEY) {"],
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return p.endsWith(".ts") && !p.endsWith(".d.ts") && !/\.test\.ts$/.test(p) ? [p] : [];
  });
}

describe("app core has no un-injected DOM globals", () => {
  it("scans core sources", () => {
    const files = sources(CORE);
    expect(files.length).toBeGreaterThan(5);
    const bad: string[] = [];
    for (const f of files) {
      const rel = relative(CORE, f);
      for (const h of findDomUses(readFileSync(f, "utf8"))) {
        if (!(ALLOWED[rel] ?? []).includes(h.text)) bad.push(`${rel}:${h.line}: ${h.text}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("flags a planted DOM use, ignoring comments and strings", () => {
    const planted = `// window.x\nconst s = "document.title";\nexport const t = document.title;\n`;
    const hits = findDomUses(planted);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.line).toBe(3);
    expect(findDomUses(`const a = globalThis.localStorage; const b = x.location;`)).toHaveLength(1);
  });

  it("loads in plain node (no DOM)", async () => {
    expect((globalThis as any).document).toBeUndefined();
    const mod = await import("../../app/src/core/index.ts");
    expect(typeof mod.Core).toBe("function");
  });
});
