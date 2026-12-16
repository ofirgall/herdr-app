import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { describe, expect, it } from "vitest";
import { bridge, routeCommand, splitPort } from "../../src/web/bridge.ts";
import type { SpawnFn } from "../../src/spawn-transport.ts";
import { fakeSshSpawn, rawRequest, startUpstream, streamRequest, webHarness } from "./helpers.ts";

type Calls = { cmd: string; args: string[] }[];

async function remote(opts: { behavior?: "run" | "fail" | "hang"; connectTimeoutMs?: number; host?: string; target?: string } = {}) {
  const up = await startUpstream();
  const url = `http://${opts.host ?? "127.0.0.1"}:${up.port}/`;
  const calls: Calls = [];
  const h = await webHarness({
    remotes: [{ name: "mb-air", state: "connected", host: opts.target ?? "me@mb-air:2222", spaces: [{ id: "s2", name: "remote", folder: "/Users/me", tabs: [{ id: "c2", name: "preview", root: { id: "r2", type: "block", content: { mod: "@web", props: { url } } } }] }] }],
    spawn: fakeSshSpawn(calls, { behavior: opts.behavior ?? "run" }),
    ...(opts.connectTimeoutMs ? { connectTimeoutMs: opts.connectTimeoutMs } : {}),
  });
  const dev = h.addDevice();
  return { up, h, dev, url, calls, port: h.web.proxy.port };
}

describe("the bridge", () => {
  it("is the script of src/tunnel.rs", () => {
    const script = bridge("127.0.0.1", 5174);
    expect(script.startsWith("sh -c 'h=127.0.0.1; p=5174; if command -v python3 >/dev/null 2>&1; then exec python3 -c \"import socket,sys,threading;")).toBe(true);
    expect(script).toContain("elif command -v nc >/dev/null 2>&1; then exec nc $h $p; else exec bash -c \"exec 3<>/dev/tcp/$h/$p; cat <&3 & exec cat >&3\"; fi'");
    expect(script.split("'").length).toBe(3); // one quoted argument, so sh, bash, zsh and fish read it alike
    // The python one-liner is the desktop's, byte for byte (Rust joins its continued lines).
    const rust = readFileSync(fileURLToPath(new URL("../../../../src/tunnel.rs", import.meta.url)), "utf8");
    const py = /let py = "((?:[^"\\]|\\.)*)";/s.exec(rust)![1]!.replace(/\\\n\s*/g, "");
    expect(script).toContain(`python3 -c "${py}" $h $p`);
    expect(() => bridge("evil; rm", 1)).toThrow();
  });

  it("the route command is ssh with the machine's target, or the --via line", () => {
    expect(splitPort("me@10.0.0.7:2222")).toEqual(["me@10.0.0.7", "2222"]);
    expect(splitPort("::1")).toEqual(["::1", null]);
    expect(splitPort("box")).toEqual(["box", null]);
    const ssh = routeCommand({ target: "me@10.0.0.7:2222", via: false }, "LINE", "/tmp/ctl");
    expect(ssh.cmd).toBe("ssh");
    expect(ssh.args).toEqual(["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ControlMaster=auto", "-o", "ControlPersist=120", "-o", "ControlPath=/tmp/ctl/%C", "-p", "2222", "me@10.0.0.7", "--", "LINE"]);
    expect(routeCommand({ target: "kubectl exec pod --", via: true }, "LINE")).toEqual({ cmd: "sh", args: ["-c", 'kubectl exec pod -- "$1"', "sh", "LINE"] });
  });
});

describe("other machines through this computer", () => {
  it("opens a page on a remote machine: the route is the machine's ssh target, the bridge runs there, the page is its port", async () => {
    const { h, dev, url, calls, port, up } = await remote();
    const cookie = await h.grant(dev.token, "mb-air", url);
    const r = await rawRequest(port, "/hello?a=1", { Cookie: `herdr-web=${cookie}` });
    expect(r.status).toBe(200);
    expect(r.body.toString()).toBe("page /hello?a=1");
    expect(up.seen.at(-1)!.headers.host).toBe(`127.0.0.1:${up.port}`);
    const ssh = calls.find((c) => c.cmd === "ssh")!;
    expect(ssh.args).toContain("me@mb-air");
    expect(ssh.args.slice(ssh.args.indexOf("-p"), ssh.args.indexOf("-p") + 2)).toEqual(["-p", "2222"]);
    expect(ssh.args).toContain("BatchMode=yes");
    expect(ssh.args.at(-2)).toBe("--");
    expect(ssh.args.at(-1)).toBe(bridge("127.0.0.1", up.port));
  });

  it("streams server-sent events through the bridge as they happen", async () => {
    const { h, dev, url, port, up } = await remote();
    const cookie = await h.grant(dev.token, "mb-air", url);
    const t = await streamRequest(port, "/sse", { Cookie: `herdr-web=${cookie}` });
    const first = t.chunks.find((x) => x.text.includes("first"))!;
    expect(first.at).toBeLessThan(up.sseEndedAt[0]! - 800);
    expect(t.chunks.map((x) => x.text).join("")).toBe("data: first\n\ndata: second\n\ndata: last\n\n");
  });

  it("passes a WebSocket through the bridge both ways", async () => {
    const { h, dev, url, port, up } = await remote();
    const cookie = await h.grant(dev.token, "mb-air", url);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/live`, { headers: { Cookie: `herdr-web=${cookie}` } });
    const got: string[] = [];
    ws.on("message", (m) => got.push(String(m)));
    await new Promise<void>((resolve, reject) => { ws.once("open", () => resolve()); ws.once("error", reject); });
    ws.send("over ssh");
    await new Promise<void>((resolve) => { const t = setInterval(() => { if (got.includes("echo:over ssh")) { clearInterval(t); resolve(); } }, 5); });
    expect(got).toEqual(["hello from server", "echo:over ssh"]);
    expect(up.wsMessages).toEqual(["over ssh"]);
    ws.close();
  });

  it("a machine reached with --via uses the via command line", async () => {
    const up = await startUpstream();
    const url = `http://localhost:${up.port}/`;
    const calls: Calls = [];
    const h = await webHarness({
      readLayout: async () => ({ spaces: [{ tabs: [{ root: { type: "block", content: { mod: "@web", props: { url } } } }] }] }),
      // `eval` as the via command: sh -c 'eval "$1"' sh <line> runs the line locally.
      listMachines: async () => [{ name: "viabox", target: "eval", via: true }],
      spawn: ((cmd, args) => { calls.push({ cmd, args }); return nodeSpawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] }); }) as SpawnFn,
    });
    const dev = h.addDevice();
    const cookie = await h.grant(dev.token, "viabox", url);
    const r = await rawRequest(h.web.proxy.port, "/v", { Cookie: `herdr-web=${cookie}` });
    expect(r.body.toString()).toBe("page /v");
    expect(calls[0]!.cmd).toBe("sh");
    expect(calls[0]!.args.slice(0, 2)).toEqual(["-c", 'eval "$1"']);
  });

  it("403 for a machine the core does not list, and for a remote page its layout does not name", async () => {
    const { h, dev, url } = await remote();
    expect((await h.open(dev.token, "nope", url)).status).toBe(403);
    expect((await h.open(dev.token, "mb-air", "http://127.0.0.1:1/")).status).toBe(403);
    // The page is named in mb-air's layout, not in this computer's.
    expect((await h.open(dev.token, "mac", url)).status).toBe(403);
  });

  it("an unreachable route (ssh fails at once) gives a 502 page that names the machine", async () => {
    const { h, dev, url, port } = await remote({ behavior: "fail" });
    const cookie = await h.grant(dev.token, "mb-air", url);
    const t0 = Date.now();
    const r = await rawRequest(port, "/", { Cookie: `herdr-web=${cookie}` });
    expect(r.status).toBe(502);
    expect(r.body.toString()).toContain("mb-air can&#39;t be reached");
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("a route that gives no bytes gets the 502 page within the time limit, and the bridge is killed", async () => {
    const children: ChildProcess[] = [];
    const up = await startUpstream();
    const url = `http://127.0.0.1:${up.port}/`;
    const h = await webHarness({
      remotes: [{ name: "mb-air", state: "connected", host: "mb-air", spaces: [{ id: "s", name: "s", folder: "/", tabs: [{ id: "c", name: "c", root: { id: "r", type: "block", content: { mod: "@web", props: { url } } } }] }] }],
      spawn: ((cmd, args) => { const c = fakeSshSpawn([], { behavior: "hang" })(cmd, args); children.push(c); return c; }) as SpawnFn,
      connectTimeoutMs: 400,
    });
    const dev = h.addDevice();
    const cookie = await h.grant(dev.token, "mb-air", url);
    const t0 = Date.now();
    const r = await rawRequest(h.web.proxy.port, "/", { Cookie: `herdr-web=${cookie}` });
    const took = Date.now() - t0;
    expect(r.status).toBe(502);
    expect(r.body.toString()).toContain("mb-air can&#39;t be reached");
    expect(took).toBeGreaterThanOrEqual(380);
    expect(took).toBeLessThan(2000);
    await new Promise((r2) => setTimeout(r2, 200));
    expect(children[0]!.killed || children[0]!.exitCode !== null || children[0]!.signalCode !== null).toBe(true);
    // A WebSocket gets a 502 too.
    const ws = new WebSocket(`ws://127.0.0.1:${h.web.proxy.port}/live`, { headers: { Cookie: `herdr-web=${cookie}` } });
    const status = await new Promise<number>((resolve) => { ws.once("unexpected-response", (_q, res) => resolve(res.statusCode!)); ws.once("error", () => {}); });
    expect(status).toBe(502);
  });
});
