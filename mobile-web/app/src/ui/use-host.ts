/**
 * Feature checks over the host data store (design D3, D11). `featureOf` is pure; `useFeature` reads
 * it for the paired host in the services, so a component redraws when the host's facts change.
 */
import type { ActionName, MachineTool, ToolFact, Tools } from "../host/api";
import type { HostData } from "../host/data";
import { useSubscription } from "./hooks";
import { useServices } from "./services";

export interface Feature { available: boolean; reason?: string }

export const NEEDS_HOST = "Needs your computer's Herdr host";
export const AGENT_TEXT_NEEDS_HOST = "Agent text needs your computer's Herdr host";
export const HOST_DOWN = "Your computer's Herdr host isn't answering";
export const HOST_OLD = "Needs a newer Herdr host on your computer";

export type FeatureName = "peek" | "git" | "ez" | "fr" | `actions.${string}`;

/** The facts a check reads (what `HostData` holds, as plain values). */
export interface HostFacts {
  state: "unpaired" | "connecting" | "live" | "down" | "unsupported";
  stale?: boolean;
  tools?: Tools;
  machineTools?: Readonly<Record<string, MachineTool>>;
  actions?: readonly ActionName[];
}

/** Which tool an action depends on (design D3: "its tool is ok"). Others depend on none. */
const ACTION_TOOL: Readonly<Record<string, "fr" | "ez" | "git" | "gh">> = { resume: "fr" };

const toolReason = (name: string, t: ToolFact | undefined, where = "here"): string =>
  !t || t.state === "missing" ? `${name} is not installed ${where}` : t.reason || `${name} is not available ${where}`;

function frOn(machine: string, tools: HostFacts["machineTools"]): Feature {
  const m = tools?.[machine];
  if (!m) return { available: false, reason: `${machine} is not connected` };
  if (!m.reachable) return { available: false, reason: `${machine} is not connected` };
  if (m.fr?.ok) return { available: true };
  return { available: false, reason: m.fr ? toolReason("fr", m.fr, `on ${machine}`) : `fr is not installed on ${machine}` };
}

/** Whether a host-backed feature is available, and the one-line reason when not. */
export function featureOf(name: FeatureName | string, f: HostFacts | undefined, machine?: string): Feature {
  const peek = name === "peek";
  if (!f || f.state === "unpaired") return { available: false, reason: peek ? AGENT_TEXT_NEEDS_HOST : NEEDS_HOST };
  if (f.state === "unsupported") return { available: false, reason: peek ? AGENT_TEXT_NEEDS_HOST : HOST_OLD };
  if (f.state !== "live" || f.stale) return { available: false, reason: peek ? AGENT_TEXT_NEEDS_HOST : f.state === "connecting" ? NEEDS_HOST : HOST_DOWN };
  const tools = f.tools;
  switch (name) {
    case "peek": return { available: true };
    case "git": return tools?.git?.ok ? { available: true } : { available: false, reason: toolReason("git", tools?.git) };
    case "ez": return tools?.ez?.ok ? { available: true } : { available: false, reason: toolReason("ez", tools?.ez) };
    case "fr": {
      if (machine) return frOn(machine, f.machineTools);
      const names = Object.keys(f.machineTools ?? {});
      const checks = names.map((n) => frOn(n, f.machineTools));
      if (checks.some((c) => c.available)) return { available: true };
      return { available: false, reason: checks[0]?.reason ?? (tools?.fr?.ok ? undefined : toolReason("fr", tools?.fr)) ?? "fr is not installed" };
    }
    default: {
      if (!name.startsWith("actions.")) return { available: false, reason: NEEDS_HOST };
      const action = name.slice("actions.".length);
      if (!f.actions?.includes(action)) return { available: false, reason: HOST_OLD };
      const need = ACTION_TOOL[action];
      if (need === "fr") {
        const r = featureOf("fr", f, machine);
        return r.available ? r : { available: false, reason: r.reason };
      }
      if (need && !tools?.[need]?.ok) return { available: false, reason: toolReason(need, tools?.[need]) };
      return { available: true };
    }
  }
}

/** The paired host's store, or undefined (not paired); redraws when the pairing changes. */
export function useHostData(): HostData | undefined {
  const s = useServices();
  useSubscription(s.host.pairing);
  return s.hostData;
}

/** Reads the facts as plain values (reading the signals subscribes the component). */
export function factsOf(d: HostData | undefined): HostFacts | undefined {
  if (!d) return undefined;
  return { state: d.state.value, stale: d.stale.value, tools: d.tools.value, machineTools: d.machineTools.value, actions: d.actions.value };
}

export function useFeature(name: FeatureName | string, machine?: string): Feature {
  return featureOf(name, factsOf(useHostData()), machine);
}

/** "Hide agent text" (design D12): the cached push pref, so it applies before the host answers. */
export function usePrivacy(): { hideText: boolean } {
  const { host } = useServices();
  useSubscription(host.pairing);
  return { hideText: !!host.pairing.get()?.prefs?.hideText };
}
