/**
 * `npm run build` output: the service worker has the push and notification-click handlers, and its
 * precache list holds only the app shell (built HTML/JS/CSS, manifest, icons; no demo chunks).
 * Builds into a temp folder with the real vite.config.ts.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "vite";

const root = join(__dirname, "../..");
let out: string;
let sw: string;

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "herdr-app-build-"));
  await build({ root, configFile: join(root, "vite.config.ts"), logLevel: "silent", build: { outDir: out, emptyOutDir: true } });
  sw = readFileSync(join(out, "sw.js"), "utf8");
}, 120_000);
afterAll(() => { if (out) rmSync(out, { recursive: true, force: true }); });

/** The injected precache manifest: `[{"revision":...,"url":"..."}...]`. */
function precached(): string[] {
  const m = /\[(\{"revision":[^\]]*)\]/.exec(sw);
  if (!m) throw new Error("no precache manifest in sw.js");
  return (JSON.parse(`[${m[1]}]`) as { url: string }[]).map((e) => e.url);
}

describe("the built service worker", () => {
  it("handles push and notificationclick, and falls back to index.html for navigations", () => {
    expect(sw).toMatch(/addEventListener\([`"']push[`"']/);
    expect(sw).toMatch(/addEventListener\([`"']notificationclick[`"']/);
    expect(sw).toContain("showNotification");
    expect(sw).toContain("setAppBadge");
    expect(sw).toContain("openWindow");
    expect(sw).toMatch(/index\.html/);
  });

  it("precaches only the app shell", () => {
    const urls = precached();
    expect(urls).toContain("index.html");
    expect(urls).toContain("manifest.webmanifest");
    expect(urls.some((u) => /^assets\/index-.*\.js$/.test(u))).toBe(true);
    for (const u of urls) expect(u).toMatch(/^(index\.html|registerSW\.js|manifest\.webmanifest|icon[-\w]*\.(svg|png)|apple-touch-icon\.png|assets\/[\w.-]+\.(js|css))$/);
    expect(urls.some((u) => /demo-/.test(u))).toBe(false);
    expect(urls).not.toContain("sw.js");
    expect(urls).not.toContain("lazy-assets.json");
    // The demo chunk is built (for ?demo) but never precached.
    expect(readdirSync(join(out, "assets")).some((f) => f.startsWith("demo-"))).toBe(true);
  });

  it("precaches the embedded conversation's core, and lists its lazy chunks for the idle fetch instead", () => {
    const urls = precached();
    // The core: the embed bundle, its one stylesheet and the Markdown worker.
    expect(urls.some((u) => /^assets\/mdp-embed-[\w-]+\.js$/.test(u))).toBe(true);
    expect(urls.some((u) => /^assets\/mdp-embed-[\w-]+\.css$/.test(u))).toBe(true);
    expect(urls.some((u) => /^assets\/md\.worker-/.test(u))).toBe(true);
    // The lazy chunks (Mermaid and its diagram parsers, KaTeX) are in lazy-assets.json, not in the install list.
    const lazy = (JSON.parse(readFileSync(join(out, "lazy-assets.json"), "utf8")) as { files: string[] }).files;
    expect(lazy.some((f) => /^assets\/mermaid-engine-/.test(f))).toBe(true);
    expect(lazy.some((f) => /^assets\/katex-/.test(f))).toBe(true);
    expect(lazy.length).toBeGreaterThan(20);
    for (const f of lazy) {
      expect(readdirSync(join(out, "assets"))).toContain(f.replace(/^assets\//, ""));
      expect(urls, f).not.toContain(f);
    }
    expect(urls.some((u) => /mermaid-engine/.test(u))).toBe(false);
    // The worker asks for them when the page is idle, and serves them from their cache.
    expect(sw).toContain("herdr-precache-lazy");
    expect(sw).toContain("lazy-assets.json");
  });
});
