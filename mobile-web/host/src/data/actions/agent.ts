/**
 * `POST /api/actions/agent` (design D5, spec host-actions "Start an agent in an open space"):
 * a tile's command, with an optional first message, in the folder of the space that holds
 * `address`, as a new tab of that space (the desktop adopts the labeled terminal).
 */
import { cwdOf } from "../../../../app/src/core";
import { HttpError } from "../../router.ts";
import type { DataFeature } from "../features.ts";
import { actionsOf, parseBody, place, tileCommand } from "./common.ts";

export const agentFeature: DataFeature = (ctx) => {
  const actions = actionsOf(ctx);
  ctx.addAction("agent");
  ctx.addRoute("POST", "/api/actions/agent", async (req) => {
    const b = parseBody(req.body, { required: ["requestId", "address", "tile"], optional: ["machine", "task"] });
    return actions.once(req, b.requestId!, async () => {
      const target = await actions.terminal(b.machine, b.address!);
      if (!target.space) throw new HttpError(409, "That terminal is not in a space yet.");
      const argv = tileCommand(await actions.tile(b.machine, b.tile!), b.task);
      const folder = target.folder ?? (cwdOf(target.record) || null);
      if (!folder) throw new HttpError(400, "That space has no folder to start in.");
      const placed = place({ space: target.space });
      const terminal = await actions.runTerminal({ argv, cwd: folder, labels: placed.labels, ...(target.on ? { machine: target.on } : {}) });
      return { terminal, space: placed.space };
    });
  });
};
