/**
 * The viewer-daemon module of the data feature set: a link per machine (`link.ts`), the HTTP client over it
 * (`client.ts`), the proxy routes (`proxy.ts`), the conversation and ask facts for the hub (`conversation.ts`,
 * `asks.ts`, `facts.ts`). Rollback: remove `mdpFeature` from data/features.ts.
 */
import { mkdirSync } from "node:fs";
import type { Host } from "../host.ts";
import type { DataContext, DataFeature } from "../data/features.ts";
import { AsksFollower } from "./asks.ts";
import { MdpClient } from "./client.ts";
import { Conversations } from "./conversation.ts";
import { factsOf } from "./facts.ts";
import type { MachineRoute } from "../web/bridge.ts";
import { registerProxy } from "./proxy.ts";

export interface MdpHandle {
  client: MdpClient;
  asks: AsksFollower;
  conversations: Conversations;
}

const handles = new WeakMap<Host, MdpHandle>();
/** The running viewer module of a host (the notifier asks it which agents have a conversation). */
export const mdpOf = (host: Host): MdpHandle | undefined => handles.get(host);

const ROUTE_TTL_MS = 10_000;

export interface MdpOptions {
  /** How often a session the daemon does not know yet is asked about again (ms). Default 5 s. */
  pollMs?: number;
}

export function startMdp(ctx: DataContext, opts: MdpOptions = {}): MdpHandle {
  const { host, mdp: links } = ctx;
  let listed: { at: number; machines: any[] } | null = null;
  const route = async (machine: string): Promise<MachineRoute | undefined> => {
    if (!listed || Date.now() - listed.at > ROUTE_TTL_MS) {
      const r: any = await host.core.call("machine.list", {}, 8000);
      listed = { at: Date.now(), machines: Array.isArray(r?.machines) ? r.machines : [] };
    }
    const m = listed.machines.find((x) => x?.name === machine);
    return typeof m?.target === "string" && m.target ? { target: m.target, via: m.via === true } : undefined;
  };
  const client = new MdpClient({
    links, spawn: host.spawn, route, log: host.log,
    controlDir: () => { const dir = host.state.path("tunnels"); mkdirSync(dir, { recursive: true, mode: 0o700 }); return dir; },
  });
  const facts = factsOf(host, ctx.hub);
  let conversations!: Conversations;
  const asks = new AsksFollower({ links, client, log: host.log, onChange: (machine) => conversations.asksChanged(machine) });
  conversations = new Conversations({ core: host.core, thisMachine: ctx.exec.thisMachine, links, client, facts, asks: () => asks, ...(opts.pollMs ? { pollMs: opts.pollMs } : {}), log: host.log });
  const handle: MdpHandle = { client, asks, conversations };
  handles.set(host, handle);
  registerProxy(ctx, client);
  conversations.start();
  host.onStopping(() => { conversations.stop(); asks.stop(); links.stop(); client.close(); });
  return handle;
}

export const makeMdpFeature = (opts: MdpOptions = {}): DataFeature => (ctx) => { startMdp(ctx, opts); };
export const mdpFeature: DataFeature = makeMdpFeature();
