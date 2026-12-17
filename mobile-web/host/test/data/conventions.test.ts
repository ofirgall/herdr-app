import { describe, expect, it } from "vitest";
import { A1, CMD, DOCS, DONE, LABELS, WATCH_LABEL, forksFile, sessionsFile } from "../../src/data/conventions.ts";

describe("conventions: the shared agent model exports the host needs (design A1)", () => {
  for (const [mod, names] of Object.entries(A1)) {
    it(`${mod} exports ${names.length} names`, async () => {
      const m = (await import(`@herdr/agent-model/${mod}.js`)) as Record<string, unknown>;
      const missing = names.filter((n) => !(n in m));
      expect(missing, `@herdr/agent-model/${mod}.js is missing`).toEqual([]);
    });
  }

  it("re-exports the constants flat", () => {
    expect(WATCH_LABEL).toBe("herdr.watch");
    expect(DONE).toBe("notify.done");
    expect(CMD).toBe("notify.cmd");
    expect(LABELS.space).toBe("herdr.space");
    expect(LABELS.fresh).toBe("herdr.fresh");
    expect(Object.keys(DOCS).length).toBeGreaterThan(0);
    expect(forksFile("/s")).toMatch(/claude-forks\.tsv$/);
    expect(sessionsFile("/s")).toMatch(/claude-sessions\.tsv$/);
  });
});
