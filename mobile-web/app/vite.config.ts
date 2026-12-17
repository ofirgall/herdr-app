import { defineConfig } from "vitest/config";
import { searchForWorkspaceRoot } from "vite";
import preact from "@preact/preset-vite";
import { VitePWA } from "vite-plugin-pwa";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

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

export default defineConfig({
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [
    stubSshNodeAlgorithms,
    buildInfo,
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
        // The worker is built on its own: keep the node-module stubs out of it (it imports none).
      },
      devOptions: { enabled: false },
    }),
  ],
  // fs.allow replaces Vite's default (the workspace root), so keep it and add the shared package
  // that node_modules/@herdr/agent-model links to (D4: dev server only, the build needs nothing).
  server: { fs: { allow: [searchForWorkspaceRoot(process.cwd()), "../../shared"] } },
  optimizeDeps: { rolldownOptions: { plugins: [stubSshNodeAlgorithms] } },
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
