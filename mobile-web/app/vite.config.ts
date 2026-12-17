import { defineConfig } from "vitest/config";
import { searchForWorkspaceRoot } from "vite";
import preact from "@preact/preset-vite";
import { VitePWA } from "vite-plugin-pwa";
import { execSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

// What the (i) sheet shows, and /version.json: the app compares the two to offer an update.
const git = (args: string): string => {
  try { return execSync(`git ${args}`, { cwd: __dirname, stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; }
};
const BUILD = {
  version: (JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string }).version,
  commit: git("rev-parse --short HEAD"),
  dirty: git("status --porcelain -- .") !== "",
  tag: git("describe --tags --always"),
  time: new Date().toISOString(),
};
const buildInfo = {
  name: "build-info",
  generateBundle(this: { emitFile(f: { type: "asset"; fileName: string; source: string }): void }) {
    this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify(BUILD) + "\n" });
  },
};

// @microsoft/dev-tunnels-ssh requires its node-crypto algorithm files inside a branch a browser
// never takes. Stub them so the bundle doesn't try to resolve node-only packages (node-rsa, ...).
// Used for the build and for the dev server's dependency pre-bundling.
const stubSshNodeAlgorithms = {
  name: "stub-ssh-node-algorithms",
  enforce: "pre" as const,
  resolveId(id: string, importer?: string) {
    if (importer && /dev-tunnels-ssh\/algorithms\/sshAlgorithms\.js$/.test(importer) && /\/node\//.test(id)) return "\0stub-node";
    if (id === "node-rsa") return "\0stub-node";
    // SshStream/SecureStream extend node's Duplex at load time; the app never creates one.
    if (importer && /dev-tunnels-ssh\//.test(importer) && (id === "stream" || id === "node:stream")) return "\0stub-stream";
    return null;
  },
  load(id: string) {
    if (id === "\0stub-node") return "export default {}; export const NodeRsa = undefined;";
    if (id === "\0stub-stream") {
      return "export class Duplex { constructor() { throw new Error('node streams are not available in the browser'); } }\n" +
        "export default { Duplex };";
    }
    return null;
  },
};

// The embedded conversation (claude-markdown-viewer/embed): its core (the bundle, its CSS, the Markdown worker)
// is precached at install like the rest of the shell. Its lazy chunks (Mermaid, the diagram parsers, KaTeX...,
// everything it loads with import() as a turn needs it) are listed in lazy-assets.json instead and fetched by the
// worker when the page is idle (src/sw/lazy-cache.ts), so the first install stays small.
//
// Worked out from the files as built (chunk names are not final earlier): the embed's static imports are core, and
// whatever else it reaches, through dynamic imports (Vite's `__vite__mapDeps` lists and `import("./x.js")`), is lazy.
let outDir = "dist";
const embedLazyAssets = {
  name: "embed-lazy-assets",
  configResolved(c: { root: string; build: { outDir: string } }) { outDir = resolve(c.root, c.build.outDir); },
};
function lazyEmbedChunks(files: string[]): string[] {
  const js = new Set(files.filter((f) => f.endsWith(".js")));
  const edges = (f: string): { stat: string[]; dyn: string[] } => {
    const text = readFileSync(join(outDir, f), "utf8");
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/") + 1) : "";
    const stat = [...text.matchAll(/(?:from|import)\s*["'`]\.\/([\w.-]+\.js)["'`]/g)].map((m) => dir + m[1]!);
    const dyn = [
      ...[...text.matchAll(/import\(\s*["'`]\.\/([\w.-]+\.js)["'`]\s*\)/g)].map((m) => dir + m[1]!),
      ...[...text.matchAll(/["'`](assets\/[\w.-]+\.js)["'`]/g)].map((m) => m[1]!),
    ];
    return { stat: stat.filter((x) => js.has(x)), dyn: dyn.filter((x) => js.has(x)) };
  };
  const embed = [...js].find((f) => /^assets\/mdp-embed-[\w-]+\.js$/.test(f));
  if (!embed) return [];
  const core = new Set<string>();
  const stack = [embed];
  for (let n = stack.pop(); n; n = stack.pop()) if (!core.has(n)) { core.add(n); stack.push(...edges(n).stat); }
  const lazy = new Set<string>();
  const queue = [...core].flatMap((n) => edges(n).dyn);
  for (let n = queue.pop(); n; n = queue.pop()) {
    if (core.has(n) || lazy.has(n)) continue;
    lazy.add(n);
    const e = edges(n);
    queue.push(...e.stat, ...e.dyn);
  }
  return [...lazy].sort();
}
/** Takes the embed's lazy chunks out of the precache list and writes them to lazy-assets.json. */
const withoutLazyEmbed = async <E extends { url: string }>(entries: E[]) => {
  const lazy = lazyEmbedChunks(entries.map((e) => e.url));
  writeFileSync(join(outDir, "lazy-assets.json"), JSON.stringify({ files: lazy }) + "\n");
  const skip = new Set(lazy);
  return { manifest: entries.filter((e) => !skip.has(e.url)), warnings: [] as string[] };
};

// The linked viewer (a file: dependency while it is uncommitted) lives outside the app: the dev server may read it.
const viewerDir = (() => { try { return realpathSync(new URL("node_modules/claude-markdown-viewer", import.meta.url)); } catch { return undefined; } })();

export default defineConfig({
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [
    stubSshNodeAlgorithms,
    buildInfo,
    embedLazyAssets,
    preact(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "script-defer",
      manifest: {
        name: "Herdr",
        short_name: "Herdr",
        description: "Your agents and terminals on herdr-core, from your phone.",
        start_url: "./",
        scope: "./",
        display: "standalone",
        orientation: "any",
        background_color: "#0E1116",
        theme_color: "#0E1116",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      // Our own worker (src/sw.ts): push and notification clicks need handlers a generated one lacks.
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      injectManifest: {
        // The app shell only: built JS/CSS/HTML and icons. Nothing at runtime: machines are reached
        // over WebSockets and the host API is same-origin fetch, never through the service worker.
        globPatterns: ["**/*.{js,css,html,svg,png,webmanifest}"],
        globIgnores: ["**/demo-*.js", "sw.js"],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        // The embed's lazy chunks are not part of the install (embedLazyAssets above).
        manifestTransforms: [withoutLazyEmbed],
        // The worker is built on its own: keep the node-module stubs out of it (it imports none).
      },
      devOptions: { enabled: false },
    }),
  ],
  // fs.allow replaces Vite's default (the workspace root), so keep it and add the shared package
  // that node_modules/@herdr/agent-model links to (D4: dev server only, the build needs nothing).
  server: { fs: { allow: [searchForWorkspaceRoot(process.cwd()), "../../shared", ...(viewerDir ? [viewerDir] : [])] } },
  // The embed finds its worker and chunks next to itself: leave it out of the dev server's pre-bundling.
  optimizeDeps: { exclude: ["claude-markdown-viewer"], rolldownOptions: { plugins: [stubSshNodeAlgorithms] } },
  build: {
    chunkSizeWarningLimit: 1024,
    rollupOptions: {
      output: {
        chunkFileNames: (chunk) => (chunk.facadeModuleId && /\/src\/demo\//.test(chunk.facadeModuleId) ? "assets/demo-[hash].js" : "assets/[name]-[hash].js"),
      },
    },
  },
  test: { environment: "node", passWithNoTests: true },
});
