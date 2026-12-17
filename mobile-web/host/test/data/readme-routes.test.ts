import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { dataHost } from "./helpers.ts";

const README = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "README.md"), "utf8");

/** `DELETE /^\/api\/notify\/watch\/(?<machine>[^/]+)\/(?<address>.+)$/` -> `DELETE /api/notify/watch/:machine/:address`. */
const readable = (route: string): string => {
  const [method, ...rest] = route.split(" ");
  let path = rest.join(" ");
  if (path.startsWith("/^")) path = "/" + path.slice(2, -2); // a RegExp route: /^...$/
  path = path.replace(/\(\?<(\w+)>[^)]*\)/g, ":$1").replace(/\\\//g, "/");
  return `${method} ${path.startsWith("//") ? path.slice(1) : path}`;
};

describe("mobile-web/README.md data routes", () => {
  it("lists every route the data module registers", async () => {
    const h = await dataHost();
    expect(h.data.routes.length).toBeGreaterThan(10);
    const missing = h.data.routes.map(readable).filter((r) => !README.includes(`\`${r}\``));
    expect(missing).toEqual([]);
  });

  it("mentions every action the snapshot lists and the new push kinds and prefs", async () => {
    const h = await dataHost();
    for (const a of h.data.actions.filter((x) => x !== "watch")) expect(README).toContain(`/api/actions/${a}`);
    for (const word of ["Command done", "ez job", "commandDone", "ezJobs"]) expect(README).toContain(word);
  });
});
