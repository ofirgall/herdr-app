/** Demo host route for GET /api/agents/:machine/:address/peek: a transcript read for the demo's Claude agents. */
import type { Peek } from "../../host/api";
import { reply, type DemoHandler } from "./index";

const PEEK = /^\/api\/agents\/([^/]+)\/([^/]+)\/peek$/;

const base = { model: "claude-opus-5-5", modelName: "opus 5.5", context: 0.42, contextText: "84k context", truncated: false };

/** What the demo "read" for `<machine>/<address>`; null: no transcript. */
export function demoPeek(machine: string, address: string, now = Date.now()): Peek | null {
  const at = (s: number) => now - s * 1000;
  switch (`${machine}/${address}`) {
    case "vps/t1":
      return {
        available: true, machine, address, ...base,
        title: "Rate limit the users routes",
        prompt: "Add a rate limit to the users routes, 60 requests a minute per token, and keep the 429 body the same as the billing routes.",
        reply: "I added `limit.ts` with a sliding window keyed by token, wired it into `routes/users.ts`, and the 429 body matches billing.\nTests pass except `limit.test.ts`, which needs a fake clock.\n\nWant me to add the fake clock?",
        recap: null, cwd: "/home/me/code/api", branch: "mobile-tree", replyAt: at(120), recapAt: null, readAt: now,
        forkedFrom: { id: "7f3a9c21-0000", label: "Port the cart totals", terminal: "t7" },
        forks: [
          { id: "b21d44e0-0000", label: "Try a token bucket instead", terminal: null },
          { id: "c9e1f007-0000", label: "Check the rate-limit tests", terminal: "t12" },
        ],
      };
    case "vps/t7":
      return {
        available: true, machine, address, ...base,
        title: null,
        prompt: "Port the cart totals to the new checkout and update the tests.",
        reply: "Totals now come from `cart.total()`. The old rounding helper is gone.",
        recap: "Porting the cart totals to checkout v2; the tests are the last thing left.",
        cwd: "/home/me/code/web-wt/checkout-v2", branch: "checkout-v2", replyAt: at(900), recapAt: at(60), readAt: now,
        forks: [{ id: "d4a8b3c1-0000", label: "Update the cart tests", terminal: null }], more: 3,
      };
    case "vps/t11":
      return {
        available: true, machine, address, ...base, modelName: "sonnet 5.5", contextText: "21k context",
        title: "Fix the login redirect", prompt: "Fix the login redirect loop on expired sessions.", reply: "Fixed: the session check ran before the cookie refresh.",
        recap: null, cwd: "/home/me/code/api-fix", branch: "fix-login", replyAt: at(30), recapAt: null, readAt: now,
      };
    case "vps/t12":
      return { available: false, reason: "no-transcript" };
    default:
      return null;
  }
}

export const routes: DemoHandler[] = [
  (req) => {
    const m = req.method === "GET" ? PEEK.exec(req.path) : null;
    if (!m) return undefined;
    const p = demoPeek(decodeURIComponent(m[1]!), decodeURIComponent(m[2]!));
    return p ? reply(200, p) : reply(404, { error: "no such agent" });
  },
];
