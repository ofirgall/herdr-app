import { describe, expect, it } from "vitest";
import { MdpClient, MdpUnavailable } from "../../src/mdp/client.ts";
import { MdpLinks, type Ensurer } from "../../src/mdp/link.ts";
import { bridge, routeCommand } from "../../src/web/bridge.ts";
import { fakeSshSpawn } from "../web/helpers.ts";
import { StubDaemon } from "./stub.ts";

async function read(r: { body: AsyncIterable<Buffer | string> }): Promise<string> {
  let t = "";
  for await (const c of r.body) t += c.toString();
  return t;
}

/** Links whose `--ensure` answers with whatever `daemon` is now (a restart swaps it). */
function setup(initial: StubDaemon, opts: { spawn?: ReturnType<typeof fakeSshSpawn>; idleMs?: number } = {}) {
  const state = { daemon: initial, ensures: 0 };
  const exec: Ensurer = async () => { state.ensures++; return { code: 0, stdout: state.daemon.ensureJson(), stderr: "" }; };
  const links = new MdpLinks({ exec, thisMachine: "mac" });
  const spawnCalls: { cmd: string; args: string[] }[] = [];
  const client = new MdpClient({
    links, spawn: opts.spawn ?? fakeSshSpawn(spawnCalls), idleMs: opts.idleMs ?? 60_000,
    route: async (m) => (m === "devbox" ? { target: "me@devbox:2222", via: false } : undefined),
    controlDir: () => "/tmp/ctl",
  });
  return { state, links, client, spawnCalls };
}

describe("mdp client, this computer", () => {
  it("sends the daemon's Host and the Bearer token", async () => {
    const d = await new StubDaemon().start();
    const { client, links } = setup(d);
    const r = await client.request("mac", { method: "GET", path: "/api/s/abc/status" });
    expect(r.status).toBe(200);
    expect(d.seen[0]!.headers.host).toBe(`127.0.0.1:${d.port}`);
    expect(d.seen[0]!.headers.authorization).toBe(`Bearer ${d.token}`);
    expect(d.seen[0]!.headers.origin).toBeUndefined();
    expect(JSON.parse(await read(r))).toMatchObject({ known: false });
    client.close(); links.stop();
  });

  it("a 401 (a restarted daemon with a new token) discovers again and the request succeeds", async () => {
    const a = await new StubDaemon("old-token").start();
    const b = await new StubDaemon("new-token").start();
    const { client, links, state } = setup(a);
    await client.request("mac", { method: "GET", path: "/api/s/abc/status" }).then(read);
    state.daemon = b;
    a.rejectNext = 99;
    const r = await client.request("mac", { method: "GET", path: "/api/s/abc/status" });
    expect(r.status).toBe(200);
    expect(b.seen.at(-1)!.headers.authorization).toBe("Bearer new-token");
    expect(state.ensures).toBe(2);
    client.close(); links.stop();
  });

  it("a refused connection (daemon on a new port) discovers again; a write is retried only when it was refused", async () => {
    const a = await new StubDaemon().start();
    const { client, links, state } = setup(a);
    await client.request("mac", { method: "GET", path: "/api/s/abc/status" }).then(read);
    const b = await new StubDaemon().start();
    b.known.add("abc");
    state.daemon = b;
    await a.close(); // port a is gone: the next connection is refused
    const r = await client.request("mac", { method: "POST", path: "/api/s/abc/submit", headers: { "content-type": "application/json" }, body: "{}" });
    expect(r.status).toBe(200);
    expect(b.hits(/submit$/)).toHaveLength(1);
    client.close(); links.stop();
  });

  it("no daemon to ask: MdpUnavailable with the reason", async () => {
    const links = new MdpLinks({ exec: async () => ({ code: 127, stdout: "", stderr: "not found" }), thisMachine: "mac" });
    const client = new MdpClient({ links, spawn: fakeSshSpawn(), route: async () => undefined });
    await expect(client.request("mac", { method: "GET", path: "/x" })).rejects.toBeInstanceOf(MdpUnavailable);
    links.stop();
  });
});

describe("mdp client, a remote machine", () => {
  it("dials through the web-pane route builder: ssh to the machine's target, the bridge to the daemon's port", async () => {
    const d = await new StubDaemon().start();
    d.known.add("abc");
    const calls: { cmd: string; args: string[] }[] = [];
    const exec: Ensurer = async () => ({ code: 0, stdout: d.ensureJson(), stderr: "" });
    const links = new MdpLinks({ exec, thisMachine: "mac" });
    const client = new MdpClient({
      links, spawn: fakeSshSpawn(calls), route: async () => ({ target: "me@devbox:2222", via: false }), controlDir: () => "/tmp/ctl",
    });
    const r = await client.request("devbox", { method: "GET", path: "/api/s/abc/index" });
    expect(r.status).toBe(200);
    await read(r);
    const expected = routeCommand({ target: "me@devbox:2222", via: false }, bridge("127.0.0.1", d.port), "/tmp/ctl");
    expect(calls[0]).toEqual({ cmd: expected.cmd, args: expected.args });
    expect(d.seen.at(-1)!.headers.host).toBe(`127.0.0.1:${d.port}`);
    expect(d.seen.at(-1)!.headers.authorization).toBe(`Bearer ${d.token}`);
    // a second request rides the same tunnel
    await client.request("devbox", { method: "GET", path: "/api/s/abc/index" }).then(read);
    expect(calls.filter((c) => c.cmd === "ssh")).toHaveLength(1);
    client.close(); links.stop();
  });

  it("closes the tunnel after it was idle", async () => {
    const d = await new StubDaemon().start();
    d.known.add("abc");
    const { client, links, spawnCalls } = setup(d, { idleMs: 80 });
    await client.request("devbox", { method: "GET", path: "/api/s/abc/index" }).then(read);
    await new Promise((r) => setTimeout(r, 40));
    await client.request("devbox", { method: "GET", path: "/api/s/abc/index" }).then(read); // reused within the idle time
    expect(spawnCalls.filter((c) => c.cmd === "ssh")).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 300));
    await client.request("devbox", { method: "GET", path: "/api/s/abc/index" }).then(read);
    expect(spawnCalls.filter((c) => c.cmd === "ssh")).toHaveLength(2); // a new tunnel after the idle close
    client.close(); links.stop();
  });

  it("a machine with no route is unreachable", async () => {
    const d = await new StubDaemon().start();
    const { client, links } = setup(d);
    await expect(client.request("nowhere", { method: "GET", path: "/x" })).rejects.toThrow(/no route/);
    client.close(); links.stop();
  });
});
