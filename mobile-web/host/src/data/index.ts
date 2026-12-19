/**
 * The data module: `GET /api/data/snapshot`, `GET /api/data/events` (SSE), the exec seam, tool
 * detection, the data hub and tracker activation. Features (data/features.ts) plug into it
 * through a `DataContext`. Rollback: remove `dataModule` from modules/index.ts.
 */
import { thisMachineName } from "../machine-name.ts";
import type { Host, HostModule } from "../host.ts";
import { onDeviceRevoked } from "../pairing/pair.ts";
import type { ApiHandler, RawHandler } from "../router.ts";
import { Activation } from "./activation.ts";
import { makeExec, type ExecSeam } from "./exec.ts";
import { type DataContext, type DataFeature, features as defaultFeatures } from "./features.ts";
import { DataHub } from "./hub.ts";
import { MdpLinks } from "../mdp/link.ts";
import { makeDataTools, type DataTools, TOOLS_TTL_MS } from "./tools.ts";

export interface DataOptions {
  features?: DataFeature[];
  machineName?: string;
  home?: string;
  now?: () => number;
  lingerMs?: number;
}

export interface DataHandle {
  hub: DataHub;
  exec: ExecSeam;
  tools: DataTools;
  activation: Activation;
  ctx: DataContext;
  /** Every route the features and the module registered, as `GET /api/data/snapshot`. */
  routes: string[];
  actions: string[];
}

const handles = new WeakMap<Host, DataHandle>();
/** The running data module of a host (tests, other modules). */
export const dataOf = (host: Host): DataHandle | undefined => handles.get(host);

export async function startData(host: Host, opts: DataOptions = {}): Promise<DataHandle> {
  const machine = opts.machineName ?? thisMachineName();
  const exec = makeExec({ runner: host.runner, core: host.core, thisMachine: machine, env: host.env, ...(opts.now ? { now: opts.now } : {}) });
  const mdp = new MdpLinks({ exec: exec.exec, thisMachine: machine, ...(host.env.HERDR_MOBILE_MDP_RUN_DIR ? { runDir: host.env.HERDR_MOBILE_MDP_RUN_DIR } : {}), log: host.log, ...(opts.now ? { now: opts.now } : {}) });
  const tools = makeDataTools({ seam: exec, mdp, ...(opts.home ? { home: opts.home } : host.env.HOME ? { home: host.env.HOME } : {}), ...(opts.now ? { now: opts.now } : {}) });
  const actions: string[] = [];
  const routes: string[] = [];
  const hub = new DataHub({ base: () => ({ machine, actions: [...actions] }), log: host.log });
  const activation = new Activation({ ...(opts.lingerMs !== undefined ? { lingerMs: opts.lingerMs } : {}), log: host.log });

  const route = (method: string, path: string | RegExp, handler: ApiHandler) => {
    host.http.router.add(method, path, handler, { auth: "device" });
    routes.push(`${method.toUpperCase()} ${path}`);
  };
  const rawRoute = (method: string, path: string | RegExp, handler: RawHandler, opts?: { rawBody?: boolean }) => {
    host.http.router.addRaw(method, path, handler, opts);
    routes.push(`${method.toUpperCase()} ${path}`);
  };
  const ctx: DataContext = {
    host, hub, exec, tools, mdp,
    addRoute: route,
    addRawRoute: rawRoute,
    addAction: (name) => { if (!actions.includes(name)) actions.push(name); },
    onActivate: (fn) => activation.onActivate(fn),
    onDeactivate: (fn) => activation.onDeactivate(fn),
  };
  const handle: DataHandle = { hub, exec, tools, activation, ctx, routes, actions };
  handles.set(host, handle);

  const refreshTools = async () => {
    try { const s = await tools.snapshot(); hub.publish("tools", null, s); } catch (e) { host.log(`data: tools: ${(e as Error).message}`); }
  };

  route("GET", "/api/data/snapshot", async () => {
    await refreshTools();
    return hub.snapshot();
  });

  host.http.router.addStream("/api/data/events", (_req, sink) => {
    activation.streamOpened();
    const off = hub.subscribe(sink);
    void refreshTools(); // a `tools` event follows the snapshot when the probes finish
    return () => { off(); activation.streamClosed(); };
  });
  routes.push("GET /api/data/events");

  // The tool facts stay current while someone looks.
  let toolsTimer: ReturnType<typeof setInterval> | undefined;
  activation.onActivate(() => { toolsTimer = setInterval(() => void refreshTools(), TOOLS_TTL_MS); toolsTimer.unref?.(); });
  activation.onDeactivate(() => { clearInterval(toolsTimer); toolsTimer = undefined; });

  // A revoked phone's streams end at once; its next request gets 401.
  onDeviceRevoked(host, (d) => { host.http.closeStreamsOf(d.id); });

  host.status.add("data", () => ({ dataStreams: hub.subscribers, dataActive: activation.active }));
  host.onStopping(() => activation.dispose());

  for (const f of opts.features ?? defaultFeatures) await f(ctx);
  return handle;
}

export const dataModule: HostModule = async (host) => { await startData(host); };
