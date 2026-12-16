import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { CommandRunner } from "../../src/runner.ts";
import { State } from "../../src/state.ts";
import { analyze, serveFile, serveWebFile, setupServe, teardownServe } from "../../src/tailscale/serve.ts";
import { tmpHome } from "../helpers.ts";

const fixture = (n: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${n}.json`, import.meta.url)), "utf8"));
const BIN = "/usr/bin/tailscale";
const DNS = "mac.tail1234.ts.net";
const T = "http://127.0.0.1:8077";

/** A tiny tailscaled: holds a serve document, answers status, applies `serve` add/off. Records every argv. */
function fakeTailscale(serve: any, funnel: any = {}, opts: { failAdd?: boolean } = {}) {
  const calls: string[][] = [];
  let doc = structuredClone(serve);
  const run: CommandRunner = async (_cmd, args) => {
    calls.push(args);
    const [sub, ...rest] = args;
    if (rest[0] === "status") return { code: 0, stdout: JSON.stringify(sub === "serve" ? doc : funnel), stderr: "" };
    const https = Number(rest.find((a) => a.startsWith("--https="))?.slice(8));
    const path = rest.find((a) => a.startsWith("--set-path="))?.slice(11) ?? "/";
    const key = `${DNS}:${https}`;
    if (rest.includes("off")) {
      delete doc.Web?.[key]?.Handlers?.[path];
      if (doc.Web?.[key] && !Object.keys(doc.Web[key].Handlers).length) { delete doc.Web[key]; delete doc.TCP?.[String(https)]; }
      return { code: 0, stdout: "", stderr: "" };
    }
    if (opts.failAdd) return { code: 1, stdout: "", stderr: "Serve is not enabled on your tailnet" };
    doc.TCP = { ...doc.TCP, [String(https)]: { HTTPS: true } };
    doc.Web = { ...doc.Web, [key]: { Handlers: { ...doc.Web?.[key]?.Handlers, [path]: { Proxy: rest[rest.length - 1] } } } };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { run, calls, get doc() { return doc; } };
}
const mutating = (calls: string[][]) => calls.filter((a) => a[1] !== "status").map((a) => a.join(" "));
const setup = (ts: ReturnType<typeof fakeTailscale>, state = new State({ dir: tmpHome() })) => {
  let out = "";
  const qrs: string[] = [];
  return { state, get out() { return out; }, qrs, go: () => setupServe({ run: ts.run, state, bin: BIN, dnsName: DNS, port: 8077, out: (t) => { out += t; }, qr: (u) => qrs.push(u), now: () => new Date("2026-01-02T03:04:05Z") }) };
};

describe("analyze", () => {
  it("reads each fixture", () => {
    const a = (n: string, f: any = {}) => analyze(fixture(n), f, 443, "/", T);
    expect(a("empty")).toEqual({ kind: "free" });
    expect(a("other-path")).toEqual({ kind: "free" });
    expect(a("taken-443")).toEqual({ kind: "taken", what: "a proxy to http://127.0.0.1:3000" });
    expect(a("ours")).toEqual({ kind: "ours" });
    expect(a("taken-by-tcp")).toEqual({ kind: "taken", what: "a TCP forwarder" });
    expect(a("funnel-on")).toEqual({ kind: "funnel" });
    expect(a("empty", fixture("funnel-on"))).toEqual({ kind: "funnel" });
    expect(a("unknown-shape").kind).toBe("unknown");
    expect(analyze("nope", {}, 443, "/", T).kind).toBe("unknown");
  });
  it("reads the live outputs of tailscale 1.106 (8443 in use by something else, 443 free)", () => {
    const serve = fixture("live-serve"), funnel = fixture("live-funnel");
    expect(analyze(serve, funnel, 443, "/", T)).toEqual({ kind: "free" });
    expect(analyze(serve, funnel, 8443, "/", T).kind).toBe("taken");
  });
});

describe("setup", () => {
  it("free 443: adds the entry, records exactly it, returns the url, prints the url and a QR", async () => {
    const ts = fakeTailscale(fixture("empty"));
    const s = setup(ts);
    expect(await s.go()).toEqual({ url: `https://${DNS}` });
    expect(mutating(ts.calls)).toEqual([`serve --bg --https=443 ${T}`]);
    expect(serveFile(s.state).load()).toEqual({ port: 443, path: "/", target: T, addedAt: "2026-01-02T03:04:05.000Z" });
    expect(s.out).toContain(`https://${DNS}`);
    expect(s.qrs).toEqual([`https://${DNS}`]);
  });
  it("443 free but another path used: adds ours, leaves the other path", async () => {
    const ts = fakeTailscale(fixture("other-path"));
    expect(await setup(ts).go()).toEqual({ url: `https://${DNS}` });
    expect(mutating(ts.calls)).toEqual([`serve --bg --https=443 ${T}`]);
    expect(Object.keys(ts.doc.Web[`${DNS}:443`].Handlers).sort()).toEqual(["/", "/docs"]);
  });
  it("443 / taken by another proxy: changes nothing, suggests 8443 and its URL", async () => {
    const ts = fakeTailscale(fixture("taken-443"));
    const s = setup(ts);
    expect(await s.go()).toBeNull();
    expect(mutating(ts.calls)).toEqual([]);
    expect(serveFile(s.state).load()).toBeNull();
    expect(s.out).toContain("already serves a proxy to http://127.0.0.1:3000");
    expect(s.out).toContain(`tailscale serve --bg --https=8443 ${T}`);
    expect(s.out).toContain(`https://${DNS}:8443`);
  });
  it("funnel on: refuses with the reason, changes nothing", async () => {
    const ts = fakeTailscale(fixture("funnel-on"), fixture("funnel-on"));
    const s = setup(ts);
    expect(await s.go()).toBeNull();
    expect(mutating(ts.calls)).toEqual([]);
    expect(s.out).toContain("refusing to publish: Tailscale Funnel is on for port 443");
  });
  it("our own entry present: reuses it, does not add again", async () => {
    const ts = fakeTailscale(fixture("ours"));
    const s = setup(ts);
    expect(await s.go()).toEqual({ url: `https://${DNS}` });
    expect(mutating(ts.calls)).toEqual([]);
    expect(s.out).toContain("reusing");
  });
  it("unknown JSON shape: changes nothing and prints the command", async () => {
    const ts = fakeTailscale(fixture("unknown-shape"));
    const s = setup(ts);
    expect(await s.go()).toBeNull();
    expect(mutating(ts.calls)).toEqual([]);
    expect(s.out).toContain(`tailscale serve --bg --https=443 ${T}`);
  });
  it("a failing add records nothing and prints the command", async () => {
    const ts = fakeTailscale(fixture("empty"), {}, { failAdd: true });
    const s = setup(ts);
    expect(await s.go()).toBeNull();
    expect(serveFile(s.state).load()).toBeNull();
    expect(s.out).toContain("Serve is not enabled on your tailnet");
  });
});

describe("teardown", () => {
  const tear = (ts: ReturnType<typeof fakeTailscale>, state: State) => {
    let out = "";
    return { get out() { return out; }, go: () => teardownServe({ run: ts.run, state, bin: BIN, out: (t) => { out += t; } }) };
  };

  it("removes only ours (other path stays), clears serve.json, and is idempotent", async () => {
    const ts = fakeTailscale(fixture("other-path"));
    const s = setup(ts);
    await s.go();
    ts.calls.length = 0;
    const t = tear(ts, s.state);
    await t.go();
    expect(mutating(ts.calls)).toEqual(["serve --https=443 off"]);
    expect(Object.keys(ts.doc.Web[`${DNS}:443`].Handlers)).toEqual(["/docs"]);
    expect(serveFile(s.state).load()).toBeNull();
    ts.calls.length = 0;
    await t.go();
    expect(ts.calls).toEqual([]); // nothing recorded: nothing to do, not even a status read
  });
  it("leaves another port's entry alone (BEFORE == AFTER for a live-like document)", async () => {
    const live = fixture("live-serve");
    const ts = fakeTailscale(live);
    const s = setup(ts);
    await s.go();
    expect(ts.doc).not.toEqual(live);
    await tear(ts, s.state).go();
    expect(ts.doc).toEqual(live);
  });
  it("does not touch a handler that is no longer ours, and says so", async () => {
    const ts = fakeTailscale(fixture("empty"));
    const s = setup(ts);
    await s.go();
    ts.doc.Web[`${DNS}:443`].Handlers["/"] = { Proxy: "http://127.0.0.1:9999" };
    ts.calls.length = 0;
    const t = tear(ts, s.state);
    await t.go();
    expect(mutating(ts.calls)).toEqual([]);
    expect(t.out).toContain("no longer ours");
    expect(serveFile(s.state).load()).toBeNull();
  });
  it("an entry already removed by hand just clears the record", async () => {
    const ts = fakeTailscale(fixture("empty"));
    const s = setup(ts);
    await s.go();
    ts.doc.Web = {}; ts.doc.TCP = {};
    ts.calls.length = 0;
    await tear(ts, s.state).go();
    expect(mutating(ts.calls)).toEqual([]);
    expect(serveFile(s.state).load()).toBeNull();
  });
  it("an unknown shape changes nothing and keeps the record", async () => {
    const ts = fakeTailscale(fixture("empty"));
    const s = setup(ts);
    await s.go();
    const bad = fakeTailscale(fixture("unknown-shape"));
    const t = tear(bad, s.state);
    await t.go();
    expect(mutating(bad.calls)).toEqual([]);
    expect(serveFile(s.state).load()).not.toBeNull();
    expect(t.out).toContain("tailscale serve --https=443 off");
  });
});

describe("web entry", () => {
  const WT = "http://127.0.0.1:8078";
  const web = (ts: ReturnType<typeof fakeTailscale>, state = new State({ dir: tmpHome() }), extra: { webPort?: number } = {}) => {
    let out = "";
    return { state, get out() { return out; }, go: () => setupServe({ run: ts.run, state, bin: BIN, dnsName: DNS, port: 8077, webListenPort: 8078, ...extra, out: (t) => { out += t; }, qr: () => {}, now: () => new Date("2026-01-02T03:04:05Z") }) };
  };
  const withEntry = (key: string, handler: unknown, base = fixture("empty")) => ({ ...base, TCP: { ...base.TCP, [key.split(":")[1]!]: { HTTPS: true } }, Web: { ...base.Web, [key]: { Handlers: handler } } });

  it("adds a second entry on 8444 to the web listener next to the app's, records each, returns the web origin", async () => {
    const ts = fakeTailscale(fixture("empty"));
    const s = web(ts);
    expect(await s.go()).toEqual({ url: `https://${DNS}`, web: { origin: `https://${DNS}:8444` } });
    expect(mutating(ts.calls)).toEqual([`serve --bg --https=443 ${T}`, `serve --bg --https=8444 ${WT}`]);
    expect(serveFile(s.state).load()).toEqual({ port: 443, path: "/", target: T, addedAt: "2026-01-02T03:04:05.000Z" });
    expect(serveWebFile(s.state).load()).toEqual({ port: 8444, path: "/", target: WT, addedAt: "2026-01-02T03:04:05.000Z", url: `https://${DNS}:8444` });
    expect(s.out).toContain(`https://${DNS}:8444`);
    expect(ts.calls.some((a) => a[0] === "funnel" && a[1] !== "status")).toBe(false);
  });

  it("makes no web entry without a web listener port (the existing result is unchanged)", async () => {
    const ts = fakeTailscale(fixture("empty"));
    expect(await setup(ts).go()).toEqual({ url: `https://${DNS}` });
    expect(mutating(ts.calls)).toEqual([`serve --bg --https=443 ${T}`]);
  });

  it("--web-port picks the https port", async () => {
    const ts = fakeTailscale(fixture("empty"));
    const s = web(ts, undefined, { webPort: 10000 });
    expect((await s.go())!.web).toEqual({ origin: `https://${DNS}:10000` });
    expect(mutating(ts.calls)).toEqual([`serve --bg --https=443 ${T}`, `serve --bg --https=10000 ${WT}`]);
  });

  it("a taken web port is left alone, the message says which port to set, and the app entry is still added", async () => {
    const taken = withEntry(`${DNS}:8444`, { "/": { Proxy: "http://127.0.0.1:3000" } });
    const ts = fakeTailscale(taken);
    const s = web(ts);
    const r = await s.go();
    expect(r!.url).toBe(`https://${DNS}`);
    expect(r!.web!.origin).toBeNull();
    expect(r!.web!.reason).toContain("https port 8444 already serves a proxy to http://127.0.0.1:3000");
    expect(r!.web!.reason).toContain("--web-port");
    expect(mutating(ts.calls)).toEqual([`serve --bg --https=443 ${T}`]);
    expect(ts.doc.Web[`${DNS}:8444`].Handlers["/"]).toEqual({ Proxy: "http://127.0.0.1:3000" });
    expect(serveWebFile(s.state).load()).toBeNull();
    expect(s.out).toContain("--web-port");
  });

  it("another path on the web port does not block it, and is left alone on stop", async () => {
    const other = withEntry(`${DNS}:8444`, { "/docs": { Proxy: "http://127.0.0.1:4000" } });
    const ts = fakeTailscale(other);
    const s = web(ts);
    expect((await s.go())!.web!.origin).toBe(`https://${DNS}:8444`);
    expect(Object.keys(ts.doc.Web[`${DNS}:8444`].Handlers).sort()).toEqual(["/", "/docs"]);
    await teardownServe({ run: ts.run, state: s.state, bin: BIN, out: () => {} });
    expect(Object.keys(ts.doc.Web[`${DNS}:8444`].Handlers)).toEqual(["/docs"]);
  });

  it("funnel on the web port: refused, nothing changed, never funnel", async () => {
    const f = { AllowFunnel: { [`${DNS}:8444`]: true } };
    const ts = fakeTailscale(fixture("empty"), f);
    const s = web(ts);
    const r = await s.go();
    expect(r!.web!.origin).toBeNull();
    expect(r!.web!.reason).toContain("Funnel is on for port 8444");
    expect(mutating(ts.calls)).toEqual([`serve --bg --https=443 ${T}`]);
    expect(ts.calls.some((a) => a[0] === "funnel" && a[1] !== "status")).toBe(false);
  });

  it("our own web entry already there: reused, not added again", async () => {
    const ours = withEntry(`${DNS}:8444`, { "/": { Proxy: WT } });
    const ts = fakeTailscale(ours);
    const s = web(ts);
    expect((await s.go())!.web).toEqual({ origin: `https://${DNS}:8444` });
    expect(mutating(ts.calls)).toEqual([`serve --bg --https=443 ${T}`]);
    expect(s.out).toContain("reusing");
  });

  it("a failing web add records nothing and prints the command", async () => {
    const ts = fakeTailscale(fixture("empty"));
    const base = ts.run;
    const run: typeof base = async (cmd, args, o) => (args.includes("--https=8444") && !args.includes("status") ? { code: 1, stdout: "", stderr: "denied", error: undefined } : base(cmd, args, o));
    const s = web({ ...ts, run });
    const r = await s.go();
    expect(r!.web!.origin).toBeNull();
    expect(serveWebFile(s.state).load()).toBeNull();
    expect(serveFile(s.state).load()).not.toBeNull();
    expect(s.out).toContain(`tailscale serve --bg --https=8444 ${WT}`);
  });

  it("stop removes both entries and leaves everything else as it was (before == after)", async () => {
    const live = fixture("live-serve");
    const ts = fakeTailscale(live);
    const s = web(ts);
    expect((await s.go())!.web!.origin).toBe(`https://${DNS}:8444`);
    expect(ts.doc).not.toEqual(live);
    await teardownServe({ run: ts.run, state: s.state, bin: BIN, out: () => {} });
    expect(ts.doc).toEqual(live);
    expect(serveFile(s.state).load()).toBeNull();
    expect(serveWebFile(s.state).load()).toBeNull();
    expect(mutating(ts.calls)).toEqual([`serve --bg --https=443 ${T}`, `serve --bg --https=8444 ${WT}`, "serve --https=443 off", "serve --https=8444 off"]);
  });

  it("a web entry changed by someone since start is not removed", async () => {
    const ts = fakeTailscale(fixture("empty"));
    const s = web(ts);
    await s.go();
    ts.doc.Web[`${DNS}:8444`].Handlers["/"] = { Proxy: "http://127.0.0.1:9999" };
    ts.calls.length = 0;
    await teardownServe({ run: ts.run, state: s.state, bin: BIN, out: () => {} });
    expect(mutating(ts.calls)).toEqual(["serve --https=443 off"]);
    expect(ts.doc.Web[`${DNS}:8444`].Handlers["/"]).toEqual({ Proxy: "http://127.0.0.1:9999" });
    expect(serveWebFile(s.state).load()).toBeNull();
  });

  it("an old serve.json (written before the web entry existed) still loads", () => {
    const state = new State({ dir: tmpHome() });
    state.ensure();
    serveFile(state).save({ port: 443, path: "/", target: T, addedAt: "2026-01-01T00:00:00.000Z" });
    expect(serveFile(state).load()).toMatchObject({ port: 443 });
    expect(serveWebFile(state).load()).toBeNull();
  });
});
