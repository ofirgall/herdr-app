/**
 * Answering one of Claude's asks from the Inbox row (design D7): the choice goes through the host's proxy to the
 * viewer daemon, which hands it to the terminal's dialog. The statuses the host passes on say what happened:
 * 200 sent, 409 answered elsewhere first, 410 closed, 422 not answerable, 503 nobody is waiting for it (`no_waiter`).
 */
import type { AskFact } from "../host/api";
import { createConversationTransport } from "./conversation-transport";
import { agentTarget } from "./open-agent";
import type { Services } from "./services";

export type AnswerResult =
  | { ok: true }
  /** `fallback`: the ask can't be answered this way; the row offers y / n / continue instead. */
  | { ok: false; text: string; fallback: boolean };

/** What the daemon's `asks/<id>/answer` takes for one tap (the viewer's ask-protocol answer shapes). */
export function answerBody(ask: AskFact, choice: { id: string; label: string }): unknown {
  if (ask.kind === "permission") return { choice: choice.id };
  return { answers: [{ question: ask.question ?? ask.summary, labels: [choice.label] }] };
}

export const ASK_TEXT = {
  answered: "Already answered on the computer",
  cancelled: "Question was cancelled",
  notAnswerable: "This ask can't be answered from the phone",
  noWaiter: "Claude isn't waiting for this one any more",
} as const;

export async function answerAsk(services: Pick<Services, "machines" | "host" | "hostData">, machineId: string, address: string, ask: AskFact, choice: { id: string; label: string }): Promise<AnswerResult> {
  const target = agentTarget(services, services.hostData, machineId, address);
  const token = services.host.pairing.get()?.token;
  if (!target || !token) return { ok: false, text: "Your computer's Herdr host isn't paired", fallback: false };
  const t = createConversationTransport({ machine: target.machine, address: target.address, token: () => token, fetch: (i, init) => services.host.api.raw(i, init) });
  let res: Response;
  try {
    res = await t.fetch(`asks/${encodeURIComponent(ask.id)}/answer`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ answer: answerBody(ask, choice), from: "phone" }),
    });
  } catch (e) {
    return { ok: false, text: `Could not reach your computer: ${e instanceof Error ? e.message : String(e)}`, fallback: false };
  }
  if (res.ok) return { ok: true };
  switch (res.status) {
    case 409: return { ok: false, text: ASK_TEXT.answered, fallback: false };
    case 410: return { ok: false, text: ASK_TEXT.cancelled, fallback: false };
    case 422: return { ok: false, text: ASK_TEXT.notAnswerable, fallback: true };
    case 503: return { ok: false, text: ASK_TEXT.noWaiter, fallback: true };
    default: {
      const body = await res.json().catch(() => null) as { error?: unknown } | null;
      return { ok: false, text: typeof body?.error === "string" ? body.error : `The host answered ${res.status}`, fallback: false };
    }
  }
}
