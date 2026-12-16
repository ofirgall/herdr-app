import "fake-indexeddb/auto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadOrCreateDeviceKey } from "../../src/ssh/keys";

const haveKeygen = spawnSync("ssh-keygen", ["-?"]).error === undefined;
if (!haveKeygen) console.warn("SKIPPING ssh-keygen test: ssh-keygen is not on PATH");

describe("device key", () => {
  it("creating twice returns the same key", async () => {
    const a = await loadOrCreateDeviceKey("iphone");
    const b = await loadOrCreateDeviceKey("other-name-ignored");
    expect(b.publicKeyLine).toBe(a.publicKeyLine);
    expect(b.fingerprint).toBe(a.fingerprint);
    expect(a.comment).toBe("herdr-iphone");
    expect(a.publicKeyLine).toMatch(/^ssh-ed25519 [A-Za-z0-9+/=]+ herdr-iphone$/);
    expect(a.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
  });

  it("the private key is not extractable", async () => {
    const k = await loadOrCreateDeviceKey("iphone");
    expect(k.cryptoKeyPair.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("pkcs8", k.cryptoKeyPair.privateKey)).rejects.toThrow();
    await expect(crypto.subtle.exportKey("jwk", k.cryptoKeyPair.privateKey)).rejects.toThrow();
  });

  it("signs with the stored key", async () => {
    const k = await loadOrCreateDeviceKey("iphone");
    const sig = await crypto.subtle.sign({ name: "Ed25519" }, k.cryptoKeyPair.privateKey, new Uint8Array([1, 2, 3]));
    expect(await crypto.subtle.verify({ name: "Ed25519" }, k.cryptoKeyPair.publicKey, sig, new Uint8Array([1, 2, 3]))).toBe(true);
  });

  it.skipIf(!haveKeygen)("the line parses with ssh-keygen -l and the fingerprint matches", async () => {
    const k = await loadOrCreateDeviceKey("iphone");
    const f = join(mkdtempSync(join(tmpdir(), "herdr-keys-")), "id.pub");
    writeFileSync(f, k.publicKeyLine + "\n");
    const r = spawnSync("ssh-keygen", ["-l", "-f", f], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(k.fingerprint);
    expect(r.stdout).toContain("ED25519");
    expect(r.stdout).toContain("herdr-iphone");
  });
});
