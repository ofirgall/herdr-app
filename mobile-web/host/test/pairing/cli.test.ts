import { describe, expect, it } from "vitest";
import { main } from "../../src/cli.ts";
import type { CliIo } from "../../src/cli-types.ts";
import { formatDevices, formatMachines } from "../../src/pairing/cli.ts";
import { parsePublicKeyLine } from "../../src/pairing/keys.ts";
import { FP_ED, harness, keygenOut, newKey, post, sshCalls } from "./helpers.ts";

function io(answers: (string | null)[] = []): CliIo & { text: string; errText: string; prompts: string[] } {
  const o = {
    text: "", errText: "", prompts: [] as string[],
    out(t: string) { o.text += t; },
    err(t: string) { o.errText += t; },
    async readLine(p: string) { o.prompts.push(p); o.text += p; return answers.length ? answers.shift()! : null; },
  };
  return o as any;
}

describe("herdr-mobile pair (CLI)", () => {
  it("prints the code, URL and where to type it, shows the fingerprint, asks y/N only, runs no ssh", async () => {
    const h = await harness({ listing: { machines: [{ name: "vps", target: "vps", via: false }] } });
    h.host.setUrl("https://mac.tail1234.ts.net");
    const out = io(["y"]);
    const done = main(["pair"], { state: h.host.state, io: out, env: h.host.env });
    await new Promise<void>((r) => { const t = setInterval(() => { if (/[0-9A-Z]{4}-[0-9A-Z]{4}/.test(out.text)) { clearInterval(t); r(); } }, 10); });
    const code = /([0-9A-Z]{4}-[0-9A-Z]{4})/.exec(out.text)![1]!;
    const key = newKey("ph");
    await post(h.base, "/api/pair", { code, publicKeyLine: key, deviceName: "iphone" });
    expect(await done).toBe(0);
    expect(out.text).toContain("https://mac.tail1234.ts.net");
    expect(out.text).toContain("Open Herdr on your phone (the home-screen app) → Pair");
    expect(out.text).toContain(`fingerprint: ${parsePublicKeyLine(key).fingerprint}`);
    expect(out.prompts).toHaveLength(1);
    expect(out.prompts[0]).toContain("[y/N]");
    expect(out.text).toContain("added to ~/.ssh/authorized_keys on this computer");
    expect(out.text).toContain("through this computer's herdr-core");
    expect(out.text).not.toContain("Could not reach");
    expect(sshCalls(h.ssh)).toEqual([]);
  });

  it("says so when the host is not running", async () => {
    const h = await harness();
    await h.stop();
    const out = io();
    expect(await main(["pair"], { state: h.host.state, io: out, env: h.host.env })).toBe(1);
    expect(out.errText).toContain("not running");
  });
});

describe("herdr-mobile devices / revoke (CLI)", () => {
  it("lists name, fingerprint, paired and last seen, then revokes by name (also a name with spaces)", async () => {
    const h = await harness();
    const run = h.pair({ answers: ["y"] });
    const sent = await post(h.base, "/api/pair", { code: await run.code, publicKeyLine: newKey(), deviceName: "Ofir's iPhone" });
    expect(sent.status).toBe(202);
    await run.result;
    let out = io();
    expect(await main(["devices"], { state: h.host.state, io: out, env: h.host.env })).toBe(0);
    expect(out.text).toMatch(/^NAME\s+FINGERPRINT\s+PAIRED\s+LAST SEEN\nOfir's iPhone\s+SHA256:\S+\s+\d{4}-\d\d-\d\d \d\d:\d\d\s+never\n$/);
    out = io();
    expect(await main(["revoke", "Ofir's", "iPhone"], { state: h.host.state, io: out, env: h.host.env })).toBe(0);
    expect(out.text).toContain(`"Ofir's iPhone" can no longer connect`);
    out = io();
    await main(["devices"], { state: h.host.state, io: out, env: h.host.env });
    expect(out.text).toContain("No paired devices");
    out = io();
    expect(await main(["revoke"], { state: h.host.state, io: out, env: h.host.env })).toBe(2);
  });

  it("devices works without a running host", () => {
    expect(formatDevices([])).toContain("No paired devices");
    expect(formatDevices([{ name: "a", fingerprint: "SHA256:x", pairedAt: "2026-01-02T03:04:00Z", lastSeenAt: null, revoked: true }])).toContain("a (revoked)");
  });
});

describe("herdr-mobile machines (CLI)", () => {
  it("prints this computer, then the names through its herdr-core", async () => {
    const h = await harness({
      listing: { machines: [{ name: "vps", id: "abcdef012345", target: "vps", via: false }, { name: "tun", target: "x", via: true }] },
      setup: (s) => { s.known["127.0.0.1"] = keygenOut("127.0.0.1", [[FP_ED, "ED25519"]]); },
    });
    const out = io();
    expect(await main(["machines"], { state: h.host.state, io: out, env: h.host.env })).toBe(0);
    expect(out.text).toBe(`mac  ofir@127.0.0.1:22  (this computer)\n    ${FP_ED}\nThrough its herdr-core:\n    vps\n    tun\n`);
    expect(formatMachines([])).toBe("");
  });

  it("without a core listing shows only this computer, and answers while the core is down", async () => {
    const h = await harness({ listCore: async () => { throw new Error("herdr-core is not connected"); } });
    const out = io();
    expect(await main(["machines"], { state: h.host.state, io: out, env: h.host.env })).toBe(0);
    expect(out.text).toContain("mac  ofir@127.0.0.1:22");
    expect(out.text).not.toContain("Through its herdr-core");
  });
});
