/** Demo host routes for POST /api/notify/watch and DELETE /api/notify/watch/:machine/:address. */
import { reply, type DemoHandler } from "./index";

const UNWATCH = /^\/api\/notify\/watch\/([^/]+)\/([^/]+)$/;

export const routes: DemoHandler[] = [
  (req) => {
    if (req.method === "POST" && req.path === "/api/notify/watch") {
      const address = String(req.body?.address ?? "");
      if (!address) return reply(400, { error: "address is required" });
      return reply(200, { machine: String(req.body?.machine ?? "vps"), address, watching: true });
    }
    const m = req.method === "DELETE" ? UNWATCH.exec(req.path) : null;
    if (!m) return undefined;
    return reply(200, { machine: decodeURIComponent(m[1]!), address: decodeURIComponent(m[2]!), watching: false });
  },
];
