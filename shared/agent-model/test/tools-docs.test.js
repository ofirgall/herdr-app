import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOOLS } from "../tools.js";

// The tool minimums are declared once, in TOOLS; the guides must say the same.
const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const section = (text) => {
  const start = text.indexOf("## Tools Herdr's agent features use");
  expect(start).toBeGreaterThan(-1);
  const next = text.indexOf("\n## ", start + 5);
  return text.slice(start, next < 0 ? undefined : next);
};

describe("defaults/AGENTS.md", () => {
  const guide = section(readFileSync(join(root, "defaults/AGENTS.md"), "utf8"));
  for (const [tool, spec] of Object.entries(TOOLS)) {
    test(`${tool}: row has the minimum and the install hint`, () => {
      const row = guide.split("\n").find((l) => l.startsWith("|") && l.includes("`" + tool + "`"));
      expect(row).toBeTruthy();
      expect(row).toContain(spec.min);
      expect(row).toContain(spec.install);
      for (const f of spec.features) expect(row).toContain(f);
    });
  }
  test("names the package and both convention pages", () => {
    for (const w of ["@herdr/agent-model", "docs/documents.md", "docs/labels.md", "shared/agent-model/tools.js"]) expect(guide).toContain(w);
  });
});

describe("mobile-web/README.md", () => {
  const readme = readFileSync(join(root, "mobile-web/README.md"), "utf8");
  test("lists every tool with its minimum", () => {
    for (const [tool, spec] of Object.entries(TOOLS)) {
      expect(readme).toMatch(new RegExp("`" + tool + "`[^\\n]*(?:\\n[^\\n-][^\\n]*)*?" + spec.min.replace(/\./g, "\\.")));
    }
  });
});
