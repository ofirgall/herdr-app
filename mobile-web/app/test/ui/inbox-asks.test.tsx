// @vitest-environment jsdom
/** Inbox quick replies from Claude's asks (design D7): the ask's own choices, an Answer button, or y / n / continue. */
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { AgentsScreen } from "../../src/ui/screens/Agents";
import { toasts } from "../../src/ui/toasts";
import { setAgent, recordingHost, summary, withAgents } from "./conv-host";
import type { AskFact } from "../../src/host/api";
import { $$, mount } from "./render";
import { agentRecord, config, makeServices, until } from "./setup";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); toasts.value = []; });

const perm: AskFact = { id: "p1", kind: "permission", summary: "Edit src/limit.ts", answerable: true, choices: [{ id: "allow_once", label: "Allow once" }, { id: "deny", label: "Deny" }] };
const single: AskFact = { id: "q1", kind: "question", summary: "Auth: which method?", question: "Which auth method?", answerable: true, choices: [{ id: "OAuth", label: "OAuth" }, { id: "API key", label: "API key" }] };
const multi: AskFact = { id: "q2", kind: "question", summary: "Which checks?", answerable: true };
const plan: AskFact = { id: "pl1", kind: "plan", summary: "Plan: add the limit", answerable: true };
const readOnly: AskFact = { id: "r1", kind: "permission", summary: "Run rm", answerable: false, choices: [{ id: "allow_once", label: "Allow once" }] };

async function inbox(asks: AskFact[] | undefined, o: { answer?: Parameters<typeof recordingHost>[0]; hideText?: boolean } = {}) {
  const host = recordingHost(o.answer, { hideText: o.hideText });
  const env = makeServices({ vps: { terminals: [agentRecord("t1", "blocked", { turn: 2, seen: 1, title: "Allow edit?" })] } }, { configs: [config("vps")], extra: { api: host.api, pairing: host.pairing } });
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  const { services, data } = withAgents(env.services, { "vps/t1": summary({ conversation: { available: true }, ...(asks ? { asks } : {}) }) });
  const m = await mount(services, <AgentsScreen />);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  await until(() => $$(m.root, ".arow").length === 1, "row");
  const labels = () => $$(m.root, ".qreplies .qreply").map((b) => b.textContent);
  const posts = () => host.seen.filter((r) => r.method === "POST");
  return { ...env, ...m, host, data, labels, posts, services };
}
const tap = (e: { root: HTMLElement }, label: string) => act(() => { $$(e.root, ".qreplies .qreply").find((b) => b.textContent === label)!.click(); });

describe("quick replies from asks", () => {
  it("no open ask (or an older host): y, n and continue write to the terminal as before", async () => {
    const a = await inbox(undefined);
    expect(a.labels()).toEqual(["y", "n", "continue"]);
    const b = await inbox([]);
    expect(b.labels()).toEqual(["y", "n", "continue"]);
  });

  it("a single-select question offers its options and answers through the proxy", async () => {
    const e = await inbox([single]);
    expect(e.labels()).toEqual(["OAuth", "API key"]);
    await tap(e, "API key");
    await until(() => e.posts().length === 1, "post");
    const p = e.posts()[0]!;
    expect(p.path).toBe("/api/mdp/vps/t1/asks/q1/answer");
    expect(p.headers.authorization).toBe("Bearer tok-123");
    expect(p.headers["x-request-id"]).toBeTruthy();
    expect(JSON.parse(p.body)).toEqual({ answer: { answers: [{ question: "Which auth method?", labels: ["API key"] }] }, from: "phone" });
    // sent: no second tap, and no terminal bytes typed
    await until(() => e.labels().join() === "Sent", "sent");
    expect(e.root.querySelector(".qreply.sent")).not.toBeNull();
  });

  it("a permission ask offers its choices and sends the choice id", async () => {
    const e = await inbox([perm]);
    expect(e.labels()).toEqual(["Allow once", "Deny"]);
    await tap(e, "Allow once");
    await until(() => e.posts().length === 1, "post");
    expect(JSON.parse(e.posts()[0]!.body)).toEqual({ answer: { choice: "allow_once" }, from: "phone" });
  });

  it("a multi-select question, a plan, and an ask the phone can't answer show Answer, which opens the conversation on the ask", async () => {
    for (const [ask, id] of [[multi, "q2"], [plan, "pl1"], [readOnly, "r1"]] as const) {
      const e = await inbox([ask]);
      expect(e.labels()).toEqual(["Answer"]);
      const a = $$(e.root, ".qreplies a.qreply")[0] as HTMLAnchorElement;
      expect(a.getAttribute("href")).toBe(`#/c/vps/t1?ask=${id}`);
      expect(e.posts()).toHaveLength(0);
      e.unmount();
    }
  });

  it("Hide agent text: the agent's words are not on the row, only Answer", async () => {
    const e = await inbox([single], { hideText: true });
    expect(e.labels()).toEqual(["Answer"]);
    expect(e.root.textContent).not.toContain("API key");
  });

  it("answered on the computer first: 409 toasts 'Already answered on the computer' and the row stays", async () => {
    const e = await inbox([single], { answer: (r) => (r.method === "POST" ? new Response(JSON.stringify({ error: "already_answered" }), { status: 409 }) : undefined) });
    await tap(e, "OAuth");
    await until(() => toasts.value.length === 1, "toast");
    expect(toasts.value[0]).toMatchObject({ text: "Already answered on the computer", error: true });
    expect(e.labels()).toEqual(["OAuth", "API key"]);
  });

  it("a closed ask: 410 toasts that the question was cancelled", async () => {
    const e = await inbox([single], { answer: (r) => (r.method === "POST" ? new Response("{}", { status: 410 }) : undefined) });
    await tap(e, "OAuth");
    await until(() => toasts.value.length === 1, "toast");
    expect(toasts.value[0]!.text).toBe("Question was cancelled");
  });

  it("nobody is waiting (503 no_waiter): a toast, then y / n / continue are offered", async () => {
    const e = await inbox([perm], { answer: (r) => (r.method === "POST" ? new Response(JSON.stringify({ error: "no_waiter" }), { status: 503 }) : undefined) });
    await tap(e, "Allow once");
    await until(() => toasts.value.length === 1, "toast");
    expect(toasts.value[0]!.error).toBe(true);
    await until(() => e.labels().join() === "y,n,continue", "fallback");
  });

  it("not answerable (422) falls back the same way; an unreachable host says so and keeps the choices", async () => {
    const a = await inbox([perm], { answer: (r) => (r.method === "POST" ? new Response("{}", { status: 422 }) : undefined) });
    await tap(a, "Deny");
    await until(() => a.labels().join() === "y,n,continue", "fallback");
    const b = await inbox([perm], { answer: (r) => { if (r.method === "POST") throw new Error("offline"); return undefined; } });
    await tap(b, "Deny");
    await until(() => toasts.value.some((t) => t.text.includes("Could not reach your computer")), "toast");
    expect(b.labels()).toEqual(["Allow once", "Deny"]);
  });

  it("the row follows the host: an ask that appears or goes changes the buttons", async () => {
    const e = await inbox([]);
    expect(e.labels()).toEqual(["y", "n", "continue"]);
    await act(() => { setAgent(e.data, "vps/t1", summary({ conversation: { available: true }, asks: [perm] })); });
    await until(() => e.labels().join() === "Allow once,Deny", "choices");
    await act(() => { setAgent(e.data, "vps/t1", summary({ conversation: { available: true }, asks: [] })); });
    await until(() => e.labels().join() === "y,n,continue", "back to keys");
  });
});
