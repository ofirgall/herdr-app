import { describe, expect, it } from "vitest";
import { RELAY_ALLOW, parseKeygenFingerprints, resolveMachines } from "../../src/pairing/machines.ts";
import { FP_ED, FP_RSA, fakeSsh, keygenOut } from "./helpers.ts";

describe("parsing", () => {
  it("reads every algorithm and ignores the found line", () => {
    expect(parseKeygenFingerprints(keygenOut("vps", [[FP_ED, "ED25519"], [FP_RSA, "RSA"]]))).toEqual([FP_ED, FP_RSA]);
    // newer OpenSSH prints `host TYPE SHA256:...` (seen on macOS)
    expect(parseKeygenFingerprints(`# Host localhost found: line 10 \nlocalhost ED25519 SHA256:dSBn8ZfJQ7Pj8O//+11LZujxSBiyzWJGzf65JZVv7u0\n`)).toEqual(["SHA256:dSBn8ZfJQ7Pj8O//+11LZujxSBiyzWJGzf65JZVv7u0"]);
    expect(parseKeygenFingerprints("# Host nope found: line 1\n")).toEqual([]);
    expect(parseKeygenFingerprints("")).toEqual([]);
  });
});

describe("machine list", () => {
  it("is this computer only: short hostname, 127.0.0.1:22, the user, known_hosts fingerprints of 127.0.0.1 and localhost", async () => {
    const ssh = fakeSsh();
    ssh.known["127.0.0.1"] = keygenOut("127.0.0.1", [[FP_ED, "ED25519"]]);
    ssh.known["localhost"] = keygenOut("localhost", [[FP_ED, "ED25519"], [FP_RSA, "RSA"]]);
    const l = await resolveMachines({ runner: ssh.runner, env: {}, hostname: "mac.local", username: "ofir" });
    expect(l).toEqual({ machines: [{ name: "mac", host: "127.0.0.1", port: 22, user: "ofir", fingerprints: [FP_ED, FP_RSA], source: "host" }], excluded: [] });
    expect(ssh.calls.every((c) => c.cmd === "ssh-keygen")).toBe(true);
  });

  it("the relay allow list is exactly 127.0.0.1:22", () => {
    expect(RELAY_ALLOW).toEqual(["127.0.0.1:22"]);
  });
});
