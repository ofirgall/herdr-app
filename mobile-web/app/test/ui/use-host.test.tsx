import { describe, expect, it } from "vitest";
import type { Tools } from "../../src/host/api";
import { AGENT_TEXT_NEEDS_HOST, HOST_DOWN, HOST_OLD, NEEDS_HOST, featureOf, type HostFacts } from "../../src/ui/use-host";
import { demoSnapshot } from "../../src/demo/host-data";

const ok = { ok: true, state: "available" as const };
const tools = (over: Partial<Tools> = {}): Tools => ({ ez: ok, fr: ok, gh: ok, git: ok, ...over });
const live = (over: Partial<HostFacts> = {}): HostFacts => ({
  state: "live", tools: tools(), actions: ["new-space", "agent", "fork", "resume", "watch"],
  machineTools: { vps: { reachable: true, fr: ok }, mbp: { reachable: true, fr: { ok: false, state: "missing", reason: "fr is not installed on mbp" } } },
  ...over,
});

describe("featureOf (design D11)", () => {
  it("no host (not paired / hand-added machine): needs the host", () => {
    expect(featureOf("git", undefined)).toEqual({ available: false, reason: NEEDS_HOST });
    expect(featureOf("peek", { state: "unpaired" })).toEqual({ available: false, reason: AGENT_TEXT_NEEDS_HOST });
    expect(featureOf("actions.fork", undefined).available).toBe(false);
  });

  it("host down, connecting, stale or old: absent with a reason; peek says agent text", () => {
    expect(featureOf("git", live({ state: "down" }))).toEqual({ available: false, reason: HOST_DOWN });
    expect(featureOf("git", live({ stale: true }))).toEqual({ available: false, reason: HOST_DOWN });
    expect(featureOf("git", live({ state: "connecting" }))).toEqual({ available: false, reason: NEEDS_HOST });
    expect(featureOf("git", live({ state: "unsupported" }))).toEqual({ available: false, reason: HOST_OLD });
    expect(featureOf("peek", live({ state: "down" })).reason).toBe(AGENT_TEXT_NEEDS_HOST);
  });

  it("peek is available while the host is live", () => {
    expect(featureOf("peek", live())).toEqual({ available: true });
  });

  it("git and ez follow their tools; a missing one says where, a too-old one gives the host's reason", () => {
    expect(featureOf("git", live())).toEqual({ available: true });
    expect(featureOf("ez", live({ tools: tools({ ez: { ok: false, state: "missing" } }) }))).toEqual({ available: false, reason: "ez is not installed here" });
    expect(featureOf("ez", live({ tools: tools({ ez: { ok: false, state: "too-old", reason: "ez 1.2 is too old (needs 1.5)" } }) })).reason).toBe("ez 1.2 is too old (needs 1.5)");
  });

  it("fr: any machine with it; one machine by name; none says why", () => {
    expect(featureOf("fr", live())).toEqual({ available: true });
    expect(featureOf("fr", live(), "vps")).toEqual({ available: true });
    expect(featureOf("fr", live(), "mbp")).toEqual({ available: false, reason: "fr is not installed on mbp" });
    expect(featureOf("fr", live(), "nas")).toEqual({ available: false, reason: "nas is not connected" });
    expect(featureOf("fr", live({ machineTools: { mbp: { reachable: true, fr: { ok: false, state: "missing" } } } }))).toEqual({ available: false, reason: "fr is not installed on mbp" });
    expect(featureOf("fr", live({ machineTools: { mbp: { reachable: true, fr: { ok: false, state: "too-old", reason: "fr 0.1 is too old" } } } })).reason).toBe("fr 0.1 is too old");
    expect(featureOf("fr", live({ machineTools: { nas: { reachable: false, fr: null } } })).available).toBe(false);
  });

  it("actions.<name>: only when listed (and its tool is ok)", () => {
    expect(featureOf("actions.fork", live())).toEqual({ available: true });
    expect(featureOf("actions.rename", live())).toEqual({ available: false, reason: HOST_OLD });
    expect(featureOf("actions.fork", live({ actions: ["new-space"] })).available).toBe(false);
    // resume needs fr on a machine
    expect(featureOf("actions.resume", live(), "vps").available).toBe(true);
    expect(featureOf("actions.resume", live(), "mbp")).toEqual({ available: false, reason: "fr is not installed on mbp" });
  });

  it("works on the demo snapshot's facts", () => {
    const s = demoSnapshot();
    expect(featureOf("ez", { state: "live", tools: s.tools, machineTools: s.machineTools, actions: s.actions }).available).toBe(true);
  });
});
