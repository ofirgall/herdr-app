/**
 * Where tapping an agent leads (design D5): its conversation when the host says one is available, else its
 * terminal. Plain shells, other agents, agents without a reachable viewer daemon and a host that predates
 * conversations all open the terminal as before. `#/t/...` links keep opening the terminal.
 */
import { originOf, type MachineManager } from "../core";
import type { AgentSummary, AskFact, ConversationFact } from "../host/api";
import { hostKeys } from "../host/tree-feed";
import type { HostData } from "../host/data";
import { conversationHref, navigate, terminalHref } from "./route";
import { useContext } from "preact/hooks";
import { ServicesContext, type Services } from "./services";

type Env = Pick<Services, "machines"> & { hostData?: HostData };

/** The agent as the host names it: `machine` and `address` are what `/api/mdp/:machine/:address` takes. */
export interface AgentTarget { machine: string; address: string; key: string; summary?: AgentSummary }

/**
 * What the host calls the session's machine. The hub keys its facts by its own name for this computer (`snapshot.machine`);
 * a host-paired machine stored under another name (the hostname changed since pairing) must still find its agents.
 * The stored name wins while the host knows an agent under it.
 */
export function hostMachineName(session: { config: { name: string; source?: string } }, hostData: HostData | undefined, address?: string): string {
  const own = session.config.name;
  const theirs = hostData?.machine?.value;
  if (session.config.source !== "host" || !theirs || theirs === own) return own;
  return address !== undefined && hostData?.agents?.value?.[`${own}/${address}`] ? own : theirs;
}

/** The host's summary of a terminal of this phone's machine `machineId` (a session id, `host:<name>` or a name). */
export function agentTarget(env: Pick<Env, "machines">, hostData: HostData | undefined, machineId: string, address: string): AgentTarget | undefined {
  const hit = env.machines.resolve(machineId, address);
  if (!hit) return undefined;
  const origin = originOf(hit.address);
  const name = hostMachineName(hit.session, hostData, hit.address);
  const key = hostKeys({ config: { name } }, hit.address);
  return {
    machine: origin ?? name,
    address: origin ? hit.address.slice(origin.length + 1) : hit.address,
    key,
    ...(hostData?.agents?.value?.[key] ? { summary: hostData.agents.value[key] } : {}),
  };
}

/** What the host says of the agent's conversation; undefined from an older host or for an unknown agent. */
export function conversationFact(env: Env, machineId: string, address: string): ConversationFact | undefined {
  return agentTarget(env, env.hostData, machineId, address)?.summary?.conversation;
}

export const conversationAvailable = (env: Env, machineId: string, address: string): boolean => conversationFact(env, machineId, address)?.available === true;

/** The agent's open asks, oldest first (none from an older host). */
export const asksOf = (env: Env, machineId: string, address: string): readonly AskFact[] => agentTarget(env, env.hostData, machineId, address)?.summary?.asks ?? [];

/** The link a tap on an agent follows. */
export function agentHref(env: Env, machineId: string, address: string): string {
  return conversationAvailable(env, machineId, address) ? conversationHref(machineId, address) : terminalHref(machineId, address);
}

/** Opens the agent: its conversation when available, else its terminal. */
export function openAgent(env: Env, machineId: string, address: string): void {
  navigate(agentHref(env, machineId, address));
}

/**
 * The same for components: reading the host's agents here redraws the component when a conversation becomes
 * (un)available, so a row's `href` and tap stay current.
 */
export function useAgentLinks(): { href(machineId: string, address: string): string; open(machineId: string, address: string): void; available(machineId: string, address: string): boolean } {
  const services = useContext(ServicesContext);
  services?.hostData?.agents?.value;
  return {
    href: (m, a) => (services ? agentHref(services, m, a) : terminalHref(m, a)),
    open: (m, a) => (services ? openAgent(services, m, a) : navigate(terminalHref(m, a))),
    available: (m, a) => !!services && conversationAvailable(services, m, a),
  };
}
