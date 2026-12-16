import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { controlCall } from "../../src/control.ts";
import { onDeviceRevoked } from "../../src/pairing/pair.ts";
import { authorizedKeysPath, parsePublicKeyLine } from "../../src/pairing/keys.ts";
import { userInfo } from "node:os";
import { harness, newKey, post, sshCalls, type Harness, type PairRun } from "./helpers.ts";

const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error("timed out"); await sleep(10); } };
const ak = (home: string) => authorizedKeysPath(home);
const devicesFile = (h: Harness) => h.host.state.path("devices.json");

async function sendCode(h: Harness, code: string, key: string, name = "iphone") {
  const r = await post(h.base, "/api/pair", { code, publicKeyLine: key, deviceName: name });
  return { status: r.status, body: (await r.json()) as any };
}
const poll = async (h: Harness, id: string) => (await (await fetch(`${h.base}/api/pair/${id}`)).json()) as any;

/** Phone side: send the code, wait for the answer to the poll. */
async function phone(h: Harness, run: PairRun, key = newKey(), name = "iphone") {
  const code = await run.code;
  const sent = await sendCode(h, code, key, name);
  expect(sent.status).toBe(202);
  let state: any;
  await until(() => run.events.length >= 0);
  for (let i = 0; i < 300; i++) {
    state = await poll(h, sent.body.id);
    if (state.state !== "waiting") break;
    await sleep(10);
  }
  return { id: sent.body.id as string, state, key, code };
}

describe("pair: confirm", () => {
  it("pairs while herdr-core is down: this computer comes with the login name, not an empty user", async () => {
    const h = await harness({ username: undefined as unknown as string, listCore: async () => { throw new Error("herdr-core is not connected"); } });
    const run = h.pair({ answers: ["y"] });
    const p = await phone(h, run);
    expect(p.state.state).toBe("paired");
    expect(p.state.machines).toEqual([{ name: "mac", host: "127.0.0.1", port: 22, user: userInfo().username, fingerprints: [], source: "host" }]);
    await run.result;
  });

  it("pairs after a yes: token once, key in authorized_keys, the paired result has only this computer, no ssh runs", async () => {
    const h = await harness({ listing: { machines: [{ name: "vps", id: "id-vps", target: "vps", via: false }] } });
    const key = newKey("phone comment");
    const run = h.pair({ answers: ["y"] });
    const p = await phone(h, run, key);
    expect(p.state).toMatchObject({
      state: "paired",
      device: { name: "iphone", fingerprint: parsePublicKeyLine(key).fingerprint },
    });
    expect(p.state.deviceToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.state.machines).toEqual([{ name: "mac", host: "127.0.0.1", port: 22, user: "ofir", fingerprints: [], source: "host" }]);
    expect(p.state.excluded).toEqual([]);
    // the request event showed the same fingerprint the phone computes
    const req = run.events.find((e) => e.name === "request")!;
    expect(req.data).toEqual({ deviceName: "iphone", fingerprint: parsePublicKeyLine(key).fingerprint });
    expect(run.prompts).toEqual([`Authorize "iphone" with key ${parsePublicKeyLine(key).fingerprint}? [y/N] `]);
    expect(await run.result).toEqual({ ok: true, device: { name: "iphone", fingerprint: parsePublicKeyLine(key).fingerprint } });
    expect(readFileSync(ak(h.home), "utf8")).toBe(parsePublicKeyLine(key).line + "\n");
    expect(sshCalls(h.ssh)).toEqual([]);
    // token returned once
    expect(await poll(h, p.id)).toEqual({ state: "paired-collected" });
    // the token works on the API
    const m = await fetch(`${h.base}/api/machines`, { headers: { Authorization: `Bearer ${p.state.deviceToken}` } });
    expect(m.status).toBe(200);
    expect(JSON.parse(readFileSync(devicesFile(h), "utf8")).devices[0].tokenHash).not.toBe(p.state.deviceToken);
  });

  it("a key already in authorized_keys under another comment is not added twice", async () => {
    const h = await harness();
    const key = newKey("old comment");
    mkdirSync(join(h.home, ".ssh"), { mode: 0o700 });
    writeFileSync(ak(h.home), key + "\n", { mode: 0o600 });
    const run = h.pair({ answers: ["y"] });
    await phone(h, run, key.replace("old comment", "new comment"));
    await run.result;
    expect(readFileSync(ak(h.home), "utf8").trim().split("\n")).toEqual([key]);
  });

  it("a second device with the same name is called iphone-2", async () => {
    const h = await harness();
    for (const want of ["iphone", "iphone-2"]) {
      const run = h.pair({ answers: ["y"] });
      const p = await phone(h, run);
      expect(p.state.device.name).toBe(want);
      await run.result;
    }
  });
});

describe("pair: decline and cancel", () => {
  it("decline: no device, no file changed, the phone is told", async () => {
    const h = await harness();
    const run = h.pair({ answers: ["n"] });
    const p = await phone(h, run);
    expect(p.state).toEqual({ state: "declined" });
    expect(await run.result).toEqual({ ok: false, reason: "declined" });
    expect(existsSync(devicesFile(h))).toBe(false);
    expect(existsSync(join(h.home, ".ssh"))).toBe(false);
  });

  /** A CLI that talks raw JSON lines so the test can hang up whenever it likes. */
  async function rawPair(h: Harness) {
    const s = connect(h.host.control.socketPath);
    let buf = "";
    const msgs: any[] = [];
    s.setEncoding("utf8");
    s.on("data", (d: string) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { msgs.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
    s.write(JSON.stringify({ id: 1, cmd: "pair", args: {} }) + "\n");
    const ev = async (name: string) => { await until(() => msgs.some((m) => m.name === name)); return msgs.find((m) => m.name === name).data; };
    return { s, ev, msgs };
  }

  it("Ctrl-C at the confirm question: no device, no file changed, the phone is told declined", async () => {
    const h = await harness();
    const cli = await rawPair(h);
    const { code } = await cli.ev("waiting");
    const sent = await sendCode(h, code, newKey());
    await cli.ev("request");
    cli.s.destroy();
    let state: any;
    for (let i = 0; i < 200 && (state = await poll(h, sent.body.id)).state === "waiting"; i++) await sleep(10);
    expect(state).toEqual({ state: "declined" });
    expect(existsSync(devicesFile(h))).toBe(false);
    expect(existsSync(join(h.home, ".ssh"))).toBe(false);
  });

  it("Ctrl-C while waiting for a phone cancels the window: its code is refused", async () => {
    const h = await harness();
    const cli = await rawPair(h);
    const { code } = await cli.ev("waiting");
    cli.s.destroy();
    await sleep(50);
    const r = await sendCode(h, code, newKey());
    expect(r.status).toBe(410);
    expect(existsSync(devicesFile(h))).toBe(false);
  });
});

describe("pair: refusals", () => {
  it("an expired code is refused as expired; the CLI is told", async () => {
    const h = await harness({ ttlMs: 120 });
    const run = h.pair();
    const code = await run.code;
    await sleep(160);
    const r = await sendCode(h, code, newKey());
    expect(r.status).toBe(410);
    expect(r.body.error).toMatch(/expired.*herdr-mobile pair/);
    expect(await run.result).toEqual({ ok: false, reason: "expired" });
    expect(run.events.at(-1)!.name).toBe("expired");
  });

  it("a code that already paired a device is refused for a second phone", async () => {
    const h = await harness();
    const run = h.pair({ answers: ["n"] });
    const code = await run.code;
    expect((await sendCode(h, code, newKey())).status).toBe(202);
    const again = await sendCode(h, code, newKey(), "other");
    expect(again.status).toBe(410);
    expect(again.body.error).toMatch(/already used/);
    await run.result;
  });

  it("5 wrong codes cancel the window; even the right code is refused until a new pair", async () => {
    const h = await harness({ random: () => "ABCD1234" });
    const run = h.pair();
    await run.code;
    const key = newKey();
    for (let i = 0; i < 4; i++) expect((await sendCode(h, "ZZZZ-9999", key)).status).toBe(403);
    expect((await sendCode(h, "ZZZZ-9999", key)).status).toBe(429);
    expect((await sendCode(h, "ABCD-1234", key)).status).toBe(429);
    expect(await run.result).toEqual({ ok: false, reason: "locked" });
    expect(run.events.at(-1)!.name).toBe("locked");
    const next = h.pair({ answers: ["n"] });
    await next.code;
    expect((await sendCode(h, "ABCD-1234", key)).status).toBe(202);
    await next.result;
  });

  it("no pairing in progress is refused without a window", async () => {
    const h = await harness();
    const r = await sendCode(h, "ABCD-1234", newKey());
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/no pairing is in progress/);
  });

  it("rejects keys that are not ssh-ed25519, and bad bodies, without burning the code", async () => {
    const h = await harness();
    const run = h.pair({ answers: ["n"] });
    const code = await run.code;
    const rsa = await sendCode(h, code, "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQC7 me");
    expect(rsa.status).toBe(400);
    expect(rsa.body.error).toMatch(/only ssh-ed25519/);
    expect((await post(h.base, "/api/pair", { code })).status).toBe(400);
    expect((await sendCode(h, "bad", newKey())).status).toBe(400);
    expect((await sendCode(h, code, newKey())).status).toBe(202); // still valid
    await run.result;
  });

  it("GET /api/pair/:id of an unknown id is 404", async () => {
    const h = await harness();
    expect((await fetch(`${h.base}/api/pair/nope`)).status).toBe(404);
  });
});

describe("machines API", () => {
  it("needs a device token, answers with this computer only, and does not need the core", async () => {
    const h = await harness({ listCore: async () => { throw new Error("herdr-core is not connected"); } });
    const run = h.pair({ answers: ["y"] });
    const p = await phone(h, run);
    await run.result;
    const auth = { Authorization: `Bearer ${p.state.deviceToken}` };
    expect((await fetch(`${h.base}/api/machines`)).status).toBe(401);
    expect((await fetch(`${h.base}/api/machines`, { headers: { Authorization: "Bearer nope" } })).status).toBe(401);
    const r = await fetch(`${h.base}/api/machines`, { headers: auth });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ machines: [{ name: "mac", host: "127.0.0.1", port: 22, user: "ofir", fingerprints: [], source: "host" }], excluded: [] });
  });

  it("the relay allows exactly 127.0.0.1:22", async () => {
    const h = await harness();
    const run = h.pair({ answers: ["y"] });
    const p = await phone(h, run);
    await run.result;
    const status = (host: string, port: number): Promise<number | "open"> => new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${h.host.http.port}/ssh?host=${host}&port=${port}`, ["herdr-relay", `token.${p.state.deviceToken}`]);
      ws.on("unexpected-response", (_q, res) => { resolve(res.statusCode ?? 0); ws.terminate(); });
      ws.on("open", () => { resolve("open"); ws.terminate(); });
      ws.on("error", () => {});
    });
    expect(await status("127.0.0.1", 22)).toBe("open");
    expect(await status("203.0.113.9", 22)).toBe(403);
    expect(await status("127.0.0.1", 2200)).toBe(403);
  });
});

describe("pair: failures", () => {
  it("when authorized_keys cannot be written, no device is left and the phone is told", async () => {
    const h = await harness();
    writeFileSync(join(h.home, ".ssh"), "a file where the folder should be");
    const run = h.pair({ answers: ["y"] });
    const p = await phone(h, run);
    expect(p.state.state).toBe("failed");
    expect(await run.result).toMatchObject({ ok: false, reason: "failed" });
    expect(JSON.parse(readFileSync(devicesFile(h), "utf8")).devices).toEqual([]);
  });
});

describe("revoke", () => {
  async function paired(h: Harness, key = newKey("lost"), name = "iphone", answers = ["y"]) {
    const run = h.pair({ answers });
    const p = await phone(h, run, key, name);
    await run.result;
    return { token: p.state.deviceToken as string, key: parsePublicKeyLine(key) };
  }
  const revoke = (h: Harness, name: string, answers: string[] = []) => {
    const events: string[] = [];
    const prompts: string[] = [];
    return controlCall<any>(h.host.control.socketPath, "revoke", { name }, {
      onEvent: (n) => events.push(n), onAsk: async (p) => { prompts.push(p); return answers.shift() ?? ""; },
    }).then((r) => ({ r, events, prompts }));
  };
  const wsStatus = (h: Harness, token: string): Promise<number | "open"> => new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${h.host.http.port}/ssh?host=127.0.0.1&port=22`, ["herdr-relay", `token.${token}`]);
    ws.on("unexpected-response", (_q, res) => { resolve(res.statusCode ?? 0); ws.terminate(); });
    ws.on("open", () => { resolve("open"); ws.terminate(); });
    ws.on("error", () => {});
  });

  it("a lost phone: token refused at once on API and relay, hook told, key gone locally, no question, no ssh", async () => {
    const h = await harness();
    const { token, key } = await paired(h);
    const told: string[] = [];
    onDeviceRevoked(h.host, (d) => { told.push(d.name); });
    const auth = { Authorization: `Bearer ${token}` };
    expect((await fetch(`${h.base}/api/machines`, { headers: auth })).status).toBe(200);
    expect(await wsStatus(h, token)).toBe("open"); // allowed target 127.0.0.1:22 may refuse TCP later; the handshake passed auth
    expect(readFileSync(ak(h.home), "utf8")).toContain(key.blob);

    const { r, events, prompts } = await revoke(h, "iphone");
    expect(r).toEqual({ ok: true, name: "iphone", removedLocal: 1 });
    expect(prompts).toEqual([]);
    expect(events).toContain("revoked");
    expect((await fetch(`${h.base}/api/machines`, { headers: auth })).status).toBe(401);
    expect(await wsStatus(h, token)).toBe(401);
    expect(told).toEqual(["iphone"]);
    expect(readFileSync(ak(h.home), "utf8")).not.toContain(key.blob);
    expect(JSON.parse(readFileSync(devicesFile(h), "utf8")).devices).toEqual([]);
    expect(sshCalls(h.ssh)).toEqual([]);
  });

  it("keeps other keys in authorized_keys", async () => {
    const h = await harness();
    mkdirSync(join(h.home, ".ssh"), { mode: 0o700 });
    writeFileSync(ak(h.home), "ssh-rsa AAAAmine me@laptop\n", { mode: 0o600 });
    await paired(h);
    await revoke(h, "iphone");
    expect(readFileSync(ak(h.home), "utf8")).toBe("ssh-rsa AAAAmine me@laptop\n");
    expect(mode(ak(h.home))).toBe("600");
  });

  it("a devices.json written by an older version (installedOn, revoked) still loads and revokes locally without ssh", async () => {
    const h = await harness();
    const { key } = await paired(h, newKey("old"), "iphone13");
    const file = JSON.parse(readFileSync(devicesFile(h), "utf8"));
    file.devices[0].installedOn = ["vps", "air"];
    writeFileSync(devicesFile(h), JSON.stringify(file));
    expect(await h.host.statusObject()).toMatchObject({ devices: 1 });
    const { r, prompts } = await revoke(h, "iphone13");
    expect(r).toEqual({ ok: true, name: "iphone13", removedLocal: 1 });
    expect(prompts).toEqual([]);
    expect(readFileSync(ak(h.home), "utf8")).not.toContain(key.blob);
    expect(JSON.parse(readFileSync(devicesFile(h), "utf8")).devices).toEqual([]);
    expect(sshCalls(h.ssh)).toEqual([]);
  });

  it("an older record that was left revoked (waiting for remotes) is finished by revoking again", async () => {
    const h = await harness();
    await paired(h, newKey(), "old-phone");
    const file = JSON.parse(readFileSync(devicesFile(h), "utf8"));
    Object.assign(file.devices[0], { revoked: true, tokenHash: "", installedOn: ["vps"] });
    writeFileSync(devicesFile(h), JSON.stringify(file));
    const { r } = await revoke(h, "old-phone");
    expect(r).toMatchObject({ ok: true, name: "old-phone" });
    expect(JSON.parse(readFileSync(devicesFile(h), "utf8")).devices).toEqual([]);
  });

  it("unknown device is an error and changes nothing", async () => {
    const h = await harness();
    await paired(h, newKey(), "iphone", ["y"]);
    await expect(revoke(h, "pixel")).rejects.toThrow(/no device named "pixel"/);
    expect(JSON.parse(readFileSync(devicesFile(h), "utf8")).devices).toHaveLength(1);
  });

  it("a hook that throws does not stop the revoke", async () => {
    const h = await harness();
    const { token } = await paired(h, newKey(), "iphone", ["y"]);
    onDeviceRevoked(h.host, () => { throw new Error("boom"); });
    const { r } = await revoke(h, "iphone");
    expect(r.ok).toBe(true);
    expect((await fetch(`${h.base}/api/machines`, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
  });
});

describe("status", () => {
  it("reports the number of paired devices", async () => {
    const h = await harness();
    expect((await h.host.statusObject()).devices).toBe(0);
    const run = h.pair({ answers: ["y"] });
    await phone(h, run);
    await run.result;
    expect((await h.host.statusObject()).devices).toBe(1);
  });
});
