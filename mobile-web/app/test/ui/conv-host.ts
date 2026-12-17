/** Test helpers for the conversation tests: a paired host whose fetch is recorded, and host data with chosen agent summaries. */
import { HostApi, type AgentSummary } from "../../src/host/api";
import { HostData } from "../../src/host/data";
import { PairingStore } from "../../src/host/pairing";
import type { Services } from "../../src/ui/services";
import { MemoryStorage } from "./setup";

export interface Seen { method: string; path: string; headers: Record<string, string>; body: string }

export const summary = (o: Partial<AgentSummary> = {}): AgentSummary => ({
  session: "s", title: null, model: null, modelName: null, context: null, contextText: null, branch: null, folder: null,
  subagents: [], shells: [], running: { subagents: 0, shells: 0 }, lineage: { parent: 0, forks: 0 }, ...o,
});

/** A host API answering from `answer`, recording each request (the data routes are not needed: host data is set directly). */
export function recordingHost(answer: (r: Seen) => Response | undefined = () => undefined, o: { hideText?: boolean } = {}) {
  const seen: Seen[] = [];
  const api = new HostApi(async (input, init) => {
    const url = new URL(input, "http://host.test");
    const r: Seen = { method: (init?.method ?? "GET").toUpperCase(), path: url.pathname + url.search, headers: { ...(init?.headers as Record<string, string> | undefined) }, body: String(init?.body ?? "") };
    seen.push(r);
    return answer(r) ?? new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  });
  const pairing = new PairingStore(new MemoryStorage());
  pairing.set({ token: "tok-123", device: { name: "p", fingerprint: "f" }, computer: "studio", pairedAt: "", excluded: [], ...(o.hideText ? { prefs: { needsYou: true, finished: false, hideText: true } } : {}) } as never);
  return { api, pairing, seen };
}

/** The services with a loaded host data store holding these agents (keyed `<machine>/<address>`). */
export function withAgents(services: Services, agents: Record<string, AgentSummary>): { services: Services; data: HostData } {
  const data = new HostData({ api: new HostApi(async () => new Response("{}")), token: () => null });
  data.apply({
    type: "snapshot", seq: 1, machine: "studio", actions: [], tools: {}, machineTools: {}, agents, places: {}, jobs: [], creates: [], watches: [], prPoller: { holder: "", state: "idle", text: "" },
  } as never);
  return { services: Object.create(services, { hostData: { get: () => data } }) as Services, data };
}

export const setAgent = (data: HostData, key: string, s: AgentSummary): void => {
  data.apply({ type: "agent", seq: data.seq.value + 1, key, value: s });
};
