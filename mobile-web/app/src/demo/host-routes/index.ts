/**
 * Demo host routes, one file per feature (`peek`, `chats`, `create`, `fork`, `watch`, `jobs`). Each file
 * exports `routes`: handlers tried in order after the built-in ones; a handler answers a request it
 * recognises and returns `undefined` for the rest. Executors fill the stubs; `demo/host.ts` only
 * walks this list.
 */
import { routes as chats } from "./chats";
import { routes as create } from "./create";
import { routes as fork } from "./fork";
import { routes as jobs } from "./jobs";
import { routes as mdp } from "./mdp";
import { routes as peek } from "./peek";
import { routes as watch } from "./watch";

export interface DemoReq {
  method: string;
  /** `url.pathname`. */
  path: string;
  url: URL;
  /** The parsed JSON body, `{}` when none. */
  body: any;
}

export type DemoHandler = (req: DemoReq) => Response | Promise<Response> | undefined;

/** A JSON answer. */
export const reply = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

export const demoRoutes: readonly DemoHandler[] = [...peek, ...chats, ...create, ...fork, ...watch, ...jobs, ...mdp];

/** The first handler that answers. */
export async function handleDemoRoute(req: DemoReq): Promise<Response | undefined> {
  for (const h of demoRoutes) {
    const r = h(req);
    if (r) return r;
  }
  return undefined;
}
