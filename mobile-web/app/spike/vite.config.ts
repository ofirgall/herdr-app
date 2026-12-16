import { defineConfig } from "vite";

// The SSH library requires its node-crypto algorithm files inside a branch a browser never takes.
// Stub them so the bundle doesn't try to resolve node-only packages (node-rsa, crypto, net, ...).
// The real app's vite.config.ts needs the same plugin.
export default defineConfig({
  plugins: [
    {
      name: "stub-ssh-node-algorithms",
      enforce: "pre",
      resolveId(id, importer) {
        if (importer && /dev-tunnels-ssh\/algorithms\/sshAlgorithms\.js$/.test(importer) && /\/node\//.test(id)) return "\0stub-node";
        if (id === "node-rsa") return "\0stub-node";
        return null;
      },
      load(id) {
        return id === "\0stub-node" ? "export default {}; export const NodeRsa = undefined;" : null;
      },
    },
  ],
});
