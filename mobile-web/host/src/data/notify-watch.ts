/**
 * Watching a command from the phone (design D5 "Watch", spec host-actions "Watch a command"):
 *   POST   /api/notify/watch                          {machine?, address}
 *   DELETE /api/notify/watch/:machine/:address        (the address percent-encoded)
 * It writes the notify shell hook's sentinel file (mode 600) and the label `herdr.watch=1` (written
 * empty to unwatch), which is what the desktop notify mod does too. This computer's terminals only.
 * The `watches` fact is every live terminal with a non-empty `herdr.watch`, whoever set it.
 */
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { HttpError } from "../router.ts";
import { WATCH_LABEL, notify } from "./conventions.ts";
import type { DataFeature } from "./features.ts";
import { actionsOf, parseBody } from "./actions/common.ts";

const REMOTE = "Watching works for this computer's terminals only.";

export const watchFeature: DataFeature = (ctx) => {
  const { host, hub, exec } = ctx;
  const actions = actionsOf(ctx);
  ctx.addAction("watch");

  const key = (address: string) => (address.includes("/") ? address : `${exec.thisMachine}/${address}`);
  const refresh = () => {
    const next = (host.core.lines?.live() ?? []).filter((t) => !!t.labels?.[WATCH_LABEL]).map((t) => key(t.address)).sort();
    if (JSON.stringify(next) !== JSON.stringify(hub.get("watches") ?? [])) hub.publish("watches", null, next);
  };
  host.onStopping(host.core.onEvents(refresh));
  refresh();

  /** A local terminal address from the request; refuses another machine's. */
  function local(machine: string | undefined, address: string): string {
    if (machine && machine !== exec.thisMachine) throw new HttpError(400, REMOTE);
    const bare = address.startsWith(`${exec.thisMachine}/`) ? address.slice(exec.thisMachine.length + 1) : address;
    if (bare.includes("/")) throw new HttpError(400, REMOTE);
    return bare;
  }
  const sentinelOf = (address: string): string => {
    const path = host.env.HOME ? notify.sentinel(host.env.HOME, address) : null;
    if (!path) throw new HttpError(503, "This computer's home folder is unknown.");
    return path;
  };

  ctx.addRoute("POST", "/api/notify/watch", async (req) => {
    const b = parseBody(req.body, { required: ["address"], optional: ["machine", "requestId"] });
    const address = local(b.machine, b.address!);
    const run = async () => {
      await actions.terminal(undefined, address); // 404 for a terminal that is not live
      const path = sentinelOf(address);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, "", { mode: 0o600 });
      chmodSync(path, 0o600);
      try {
        await host.core.call("terminal.label", { terminal: address, labels: { [WATCH_LABEL]: "1" } });
      } catch (e) {
        rmSync(path, { force: true });
        throw new HttpError(/not connected|lost the core|no reply/i.test((e as Error).message) ? 503 : 400, (e as Error).message);
      }
      refresh();
      return { machine: exec.thisMachine, address, watching: true };
    };
    return b.requestId ? actions.once(req, b.requestId, run) : run();
  });

  ctx.addRoute("DELETE", /^\/api\/notify\/watch\/(?<machine>[^/]+)\/(?<address>.+)$/, async (req) => {
    const dec = (s: string) => { try { return decodeURIComponent(s); } catch { throw new HttpError(400, "Bad address."); } };
    const address = local(dec(req.params.machine!), dec(req.params.address!));
    const known = (host.core.lines?.live() ?? []).some((t) => t.address === address);
    rmSync(sentinelOf(address), { force: true });
    if (known) {
      try { await host.core.call("terminal.label", { terminal: address, labels: { [WATCH_LABEL]: "" } }); } catch (e) {
        throw new HttpError(/not connected|lost the core|no reply/i.test((e as Error).message) ? 503 : 400, (e as Error).message);
      }
    }
    refresh();
    return { machine: exec.thisMachine, address, watching: false };
  });
};
