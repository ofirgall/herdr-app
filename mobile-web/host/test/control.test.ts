import { spawn } from "node:child_process";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { Control, ControlError, ControlUnavailable, controlAlive, controlCall } from "../src/control.ts";
import { Host } from "../src/host.ts";
import { State } from "../src/state.ts";
import { fakeCore, makeDist, tmpHome } from "./helpers.ts";

const opened: Control[] = [];
afterEach(async () => { for (const c of opened.splice(0)) await c.close(); });

async function control(): Promise<Control> {
  const state = new State({ dir: tmpHome() });
  state.ensure();
  const c = new Control(state.path("control.sock"));
  opened.push(c);
  await c.listen();
  return c;
}

describe("control socket", () => {
  it("is mode 600 and answers commands", async () => {
    const c = await control();
    expect(statSync(c.socketPath).mode & 0o777).toBe(0o600);
    c.add("echo", ({ args }) => ({ got: args }));
    expect(await controlCall(c.socketPath, "echo", { a: 1 })).toEqual({ got: { a: 1 } });
  });

  it("unknown commands and handler errors reach the client as ControlError", async () => {
    const c = await control();
    c.add("boom", () => { throw new Error("it broke"); });
    await expect(controlCall(c.socketPath, "nope")).rejects.toThrow(/unknown command: nope/);
    await expect(controlCall(c.socketPath, "boom")).rejects.toThrow(ControlError);
    await expect(controlCall(c.socketPath, "boom")).rejects.toThrow("it broke");
  });

  it("round-trips an interactive command: events out, a question, the answer back", async () => {
    const c = await control();
    c.add("pair", async (ctx) => {
      ctx.emit("waiting", { code: "ABCD" });
      const name = await ctx.ask("Name? ");
      const ok = await ctx.confirm(`Allow ${name}?`);
      return { name, ok };
    });
    const events: unknown[] = [];
    const prompts: string[] = [];
    const answers = ["phone", "y"];
    const result = await controlCall(c.socketPath, "pair", {}, {
      onEvent: (n, d) => events.push([n, d]),
      onAsk: async (p) => { prompts.push(p); return answers.shift()!; },
    });
    expect(result).toEqual({ name: "phone", ok: true });
    expect(events).toEqual([["waiting", { code: "ABCD" }]]);
    expect(prompts).toEqual(["Name? ", "Allow phone? [y/N] "]);
  });

  it("confirm: empty takes the default, anything but yes is no", async () => {
    const c = await control();
    c.add("c", async (ctx) => [await ctx.confirm("a"), await ctx.confirm("b", true), await ctx.confirm("c", true)]);
    const answers = ["", "", "nope"];
    expect(await controlCall(c.socketPath, "c", {}, { onAsk: async () => answers.shift()! })).toEqual([false, true, false]);
  });

  it("a question with nobody to answer fails the call", async () => {
    const c = await control();
    c.add("q", (ctx) => ctx.ask("?"));
    await expect(controlCall(c.socketPath, "q")).rejects.toThrow(/no answer is possible/);
  });

  it("aborts the handler's signal when the client goes away", async () => {
    const c = await control();
    let aborted!: () => void;
    const seen = new Promise<void>((r) => { aborted = r; });
    c.add("wait", async (ctx) => {
      ctx.signal.addEventListener("abort", aborted);
      await ctx.ask("never answered");
    });
    await expect(controlCall(c.socketPath, "wait", {}, { onAsk: () => Promise.reject(new Error("user hit ctrl-c")) })).rejects.toThrow("ctrl-c");
    await seen;
  });

  it("reports ControlUnavailable when nothing runs", async () => {
    const state = new State({ dir: tmpHome() });
    state.ensure();
    await expect(controlCall(state.path("control.sock"), "ping")).rejects.toBeInstanceOf(ControlUnavailable);
    expect(await controlAlive(state.path("control.sock"))).toBe(false);
  });

  it("refuses a second host on the same socket", async () => {
    const c = await control();
    await expect(new Control(c.socketPath).listen()).rejects.toThrow(/already running/);
    expect(await controlAlive(c.socketPath)).toBe(true);
  });

  it("removes a stale socket left by a killed process, and listens", async () => {
    const state = new State({ dir: tmpHome() });
    state.ensure();
    const sock = state.path("control.sock");
    const child = spawn(process.execPath, ["-e", `require("net").createServer().listen(${JSON.stringify(sock)}, () => console.log("up")); setInterval(() => {}, 1000)`], { stdio: ["ignore", "pipe", "ignore"] });
    await new Promise<void>((r) => child.stdout.once("data", () => r()));
    child.kill("SIGKILL");
    await new Promise((r) => child.once("exit", r));
    expect(existsSync(sock)).toBe(true); // stale: the file stays after kill -9
    expect(await controlAlive(sock)).toBe(false);
    const c = new Control(sock);
    opened.push(c);
    await c.listen();
    expect(await controlAlive(sock)).toBe(true);
  });

  it("removes a stale non-socket file too, and the socket on close", async () => {
    const state = new State({ dir: tmpHome() });
    state.ensure();
    writeFileSync(state.path("control.sock"), "");
    const c = new Control(state.path("control.sock"));
    await c.listen();
    await c.close();
    expect(existsSync(c.socketPath)).toBe(false);
  });
});

describe("host over the control socket", () => {
  async function host(extra: Partial<ConstructorParameters<typeof Host>[0]> = {}): Promise<Host> {
    const core = fakeCore();
    const h = new Host({
      state: new State({ dir: tmpHome() }), dist: makeDist(), port: 0, log: () => {},
      coreTransport: () => core.connect(), ...extra,
    });
    await h.start();
    return h;
  }

  it("status returns uptime, url, core, devices, push, last error and module fields", async () => {
    const h = await host();
    h.status.add("pairing", () => ({ devices: 3, push: true }));
    h.status.add("x", () => ({ extra: "yes" }));
    h.status.add("bad", () => { throw new Error("nope"); });
    h.setUrl("https://mac.tail.ts.net");
    h.reportError(new Error("last thing"));
    await h.core.whenConnected(3000);
    const s: any = await controlCall(h.control.socketPath, "status");
    expect(s.uptimeMs).toBeGreaterThanOrEqual(0);
    expect(s).toMatchObject({
      url: "https://mac.tail.ts.net", devices: 3, push: true, lastError: "last thing", extra: "yes",
      core: { state: "connected", error: null }, pid: process.pid, providerErrors: { bad: "nope" },
    });
    expect(s.core.version).toMatch(/\d+\.\d+\.\d+/);
    await h.shutdown();
  });

  it("stop shuts the host down: the socket goes away and `done` resolves", async () => {
    const h = await host();
    const order: string[] = [];
    h.onStopping(() => { order.push("hook"); });
    expect(await controlCall(h.control.socketPath, "stop")).toEqual({ stopping: true });
    await h.done;
    expect(order).toEqual(["hook"]);
    expect(await controlAlive(h.control.socketPath)).toBe(false);
    expect(existsSync(h.control.socketPath)).toBe(false);
    expect(h.core.state).toBe("stopped");
  });

  it("modules register routes, commands and status before listening; a failing stop hook does not block", async () => {
    const h = await host({
      modules: [(m) => {
        m.http.router.add("GET", "/api/mod", () => ({ mod: true }), { auth: "open" });
        m.control.add("hi", () => "hello");
        m.onStopping(() => { throw new Error("hook bad"); });
      }],
    });
    expect((await fetch(`http://127.0.0.1:${h.http.port}/api/mod`)).status).toBe(200);
    expect(await controlCall(h.control.socketPath, "hi")).toBe("hello");
    await h.shutdown();
    await h.done;
  });

  it("a second host on the same state folder fails to start", async () => {
    const h = await host();
    const second = new Host({ state: h.state, dist: makeDist(), port: 0, log: () => {}, coreTransport: () => fakeCore().connect() });
    await expect(second.start()).rejects.toThrow(/already running/);
    await h.shutdown();
  });
});
