/**
 * Demo host route for POST /api/actions/fork: answers with a new terminal, as the host does once the fork's
 * chat shows. A first message containing "timeout" makes the fork's tab appear but the chat never start (504
 * with the tab's terminal); "nochat" answers the "No Claude chat to fork here" refusal.
 */
import { reply, type DemoHandler } from "./index";

let n = 0;

export const routes: DemoHandler[] = [
  (req) => {
    if (req.method !== "POST" || req.path !== "/api/actions/fork") return undefined;
    const message = String(req.body?.message ?? "");
    if (/nochat/i.test(message)) return reply(409, { error: "No Claude chat to fork here" });
    const terminal = `t${900 + n++}`;
    if (/timeout/i.test(message)) return reply(504, { error: "The fork did not start within 30 s: its message was not sent", terminal });
    return reply(200, { terminal, session: `demo-fork-${n}`, space: "s-api" });
  },
];
