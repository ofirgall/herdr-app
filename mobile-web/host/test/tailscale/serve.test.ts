import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { CommandRunner } from "../../src/runner.ts";
import { State } from "../../src/state.ts";
import { analyze, serveFile, setupServe, teardownServe } from "../../src/tailscale/serve.ts";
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
