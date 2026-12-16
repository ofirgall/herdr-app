import { describe, expect, it } from "vitest";
import { MAC_TAILSCALE, hcPath, tailscalePath } from "../src/bins.ts";
import { formatChecks, runChecks, type CheckDeps } from "../src/checks.ts";
import { spawnTransport } from "../src/spawn-transport.ts";
import { fakeCore, fakeRunner, makeDist, tmpDir } from "./helpers.ts";

const TS = "/fake/tailscale";
const bins = { env: { PATH: "/fake" }, isExecutable: (p: string) => p === TS };
const status = (o: object) => JSON.stringify({ BackendState: "Running", Self: { DNSName: "mac.tail-abc.ts.net." }, CertDomains: ["mac.tail-abc.ts.net"], ...o });

function deps(over: Partial<CheckDeps> & { ts?: string } = {}): CheckDeps {
  const { ts, ...rest } = over;
  return {
    run: fakeRunner({ [`${TS} status --json`]: ts ?? status({}) }),
    coreTransport: () => fakeCore().connect(),
    probeTcp: async () => true,
    platform: "linux",
    dist: makeDist(),
    bins,
    ...rest,
  };
}

describe("start checks", () => {
  it("passes when everything is fine", async () => {
    const r = await runChecks(deps());
    expect(r.allOk).toBe(true);
    expect(r.results.map((x) => x.id)).toEqual(["tailscale", "https", "core", "sshd", "dist"]);
    expect(r.results[0]!.details).toMatchObject({ dnsName: "mac.tail-abc.ts.net", binary: TS });
    expect(formatChecks(r)).not.toContain("FAIL");
  });

  it("tailscale not running (Stopped): message and fix, https not checked", async () => {
    const r = await runChecks(deps({ ts: status({ BackendState: "Stopped" }) }));
    expect(r.ok("tailscale")).toBe(false);
    expect(r.ok("https")).toBe(false);
    const t = r.results.find((x) => x.id === "tailscale")!;
    expect(t.message).toContain("not running (state: Stopped)");
    expect(t.fix).toContain("tailscale up");
    expect(r.ok("core") && r.ok("sshd") && r.ok("dist")).toBe(true); // the other parts still pass
  });

  it("not logged in (NeedsLogin) says to log in", async () => {
    const r = await runChecks(deps({ ts: status({ BackendState: "NeedsLogin" }) }));
    expect(r.results.find((x) => x.id === "tailscale")!.fix).toContain("Log in");
  });

  it("tailscale missing or unparseable", async () => {
    const none = await runChecks(deps({ bins: { env: { PATH: "/fake" }, isExecutable: () => false } }));
    expect(none.results[0]!.message).toContain("not found");
    expect(none.results[0]!.fix).toContain("tailscale.com/download");
    const junk = await runChecks(deps({ ts: "not json" }));
    expect(junk.results[0]!.ok).toBe(false);
  });

  it("no certificates: https fails with its fix, tailscale itself is ok", async () => {
    const r = await runChecks(deps({ ts: status({ CertDomains: [] }) }));
    expect(r.ok("tailscale")).toBe(true);
    const h = r.results.find((x) => x.id === "https")!;
    expect(h.ok).toBe(false);
    expect(h.fix).toContain("HTTPS Certificates");
  });

  it("core too old (fake core hello)", async () => {
    const r = await runChecks(deps({ coreTransport: () => fakeCore("0.1.0").connect() }));
    const c = r.results.find((x) => x.id === "core")!;
    expect(c.ok).toBe(false);
    expect(c.message).toMatch(/0\.1\.0 is too old/);
    expect(c.fix).toContain("Update Herdr");
  });

  it("hc not installed (spawn fails)", async () => {
    const r = await runChecks(deps({ coreTransport: () => spawnTransport("/nonexistent/herdr-test-hc", ["connect"]) }));
    const c = r.results.find((x) => x.id === "core")!;
    expect(c.ok).toBe(false);
    expect(c.message).toContain("`hc` was not found");
  });

  it("port 22 closed on macOS: Remote Login text", async () => {
    const r = await runChecks(deps({ probeTcp: async () => false, platform: "darwin" }));
    const s = r.results.find((x) => x.id === "sshd")!;
    expect(s.ok).toBe(false);
    expect(s.fix).toBe("Turn on System Settings → General → Sharing → Remote Login.");
    expect(formatChecks(r)).toContain("Remote Login");
    expect(r.ok("tailscale") && r.ok("core")).toBe(true);
  });

  it("port 22 closed on Linux names the ssh server instead", async () => {
    const r = await runChecks(deps({ probeTcp: async () => false, platform: "linux" }));
    expect(r.results.find((x) => x.id === "sshd")!.fix).toContain("OpenSSH server");
  });

  it("app dist missing", async () => {
    const r = await runChecks(deps({ dist: tmpDir("nodist-") }));
    const d = r.results.find((x) => x.id === "dist")!;
    expect(d.ok).toBe(false);
    expect(d.fix).toContain("npm run build");
  });

  it("a real TCP probe sees a closed port", async () => {
    const { tcpProbe } = await import("../src/checks.ts");
    expect(await tcpProbe("127.0.0.1", 1, 500)).toBe(false);
  });
});

describe("binary lookup", () => {
  it("tailscale: PATH first, then the macOS app", () => {
    expect(tailscalePath({ env: { PATH: "/a:/b" }, isExecutable: (p) => p === "/b/tailscale" })).toBe("/b/tailscale");
    expect(tailscalePath({ env: { PATH: "/a" }, isExecutable: (p) => p === MAC_TAILSCALE })).toBe(MAC_TAILSCALE);
    expect(tailscalePath({ env: { PATH: "/a" }, isExecutable: () => false })).toBeNull();
  });
  it("hc: PATH first, then ~/.local/bin/hc", () => {
    expect(hcPath({ env: { PATH: "/a" }, home: "/h", isExecutable: (p) => p === "/a/hc" })).toBe("/a/hc");
    expect(hcPath({ env: { PATH: "/a" }, home: "/h", isExecutable: (p) => p === "/h/.local/bin/hc" })).toBe("/h/.local/bin/hc");
    expect(hcPath({ env: { PATH: "" }, home: "/h", isExecutable: () => false })).toBeNull();
  });
});
