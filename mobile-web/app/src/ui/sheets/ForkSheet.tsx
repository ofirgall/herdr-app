/**
 * Fork this chat (ux-spec 5.3): a new Claude chat that starts from everything this one said, opened as a new
 * tab next to it on the computer (never a split). `POST /api/actions/fork` waits up to 30 s for the fork to
 * start; its terminal opens on success. `useForkOffer` says whether the agent sheet offers it.
 */
import { forkName, sessionId } from "@herdr/agent-model/fork.js";
import { useState } from "preact/hooks";
import { agentRows, locate, originOf, programOf } from "../../core";
import { agentKey } from "../../host/data";
import { Sheet, StatusMark } from "../components";
import { useSubscription } from "../hooks";
import { navigate, terminalHref } from "../route";
import { useServices } from "../services";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { useFeature, useHostData } from "../use-host";
import { requestId, useHostCall, viaHost } from "./host-call";

export interface ForkIds { machineId: string; address: string }

export const FORK_SENTENCE = "A new chat that starts from everything this one has said so far. This chat keeps going and is not changed.";
export const NOT_CLAUDE = (transcript: string) => `Not a Claude transcript: ${transcript}`;
export const FORK_TIMEOUT = "The fork did not start within 30 s: its message was not sent";

/** Fork chat is offered for a Claude agent with a transcript on a paired computer whose host forks. */
export function useForkOffer(machineId: string, address: string): boolean {
  const { machines } = useServices();
  useSubscription(machines);
  const feature = useFeature("actions.fork");
  const session = machines.get(machineId);
  const record = session?.state.terminals.find((t) => t.address === address);
  if (!session || !record || !viaHost(session) || originOf(address) || !feature.available) return false;
  return programOf(record) === "claude" && !!record.labels?.["claude.transcript"];
}

export function ForkSheet({ ids }: { ids: ForkIds }) {
  const { machineId, address } = ids;
  const { machines } = useServices();
  useSubscription(machines);
  const call = useHostCall();
  const data = useHostData();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const session = machines.get(machineId);
  const st = session?.state;
  const record = st?.terminals.find((t) => t.address === address);
  if (!session || !st || !record) {
    return <Sheet label="Fork this chat" onClose={closeSheet}><h2>Fork this chat</h2><p class="muted">This chat is gone.</p></Sheet>;
  }
  const row = st.rows.find((r) => r.address === address) ?? agentRows({ id: session.config.id, name: session.config.name }, [record], { layout: st.layout })[0];
  const where = locate(st.layout, address);
  const summary = data?.agents.value[agentKey(session.config.name, address)];
  const title = summary?.title || row?.title || record.title || address;
  const place = [where?.space.name, where?.tab.name].filter(Boolean).join(" · ");
  const computer = session.config.hostComputer ?? session.config.name;
  const tabName = forkName(where?.tab.name ?? "");

  const fork = async () => {
    if (!call || busy) return;
    // A transcript that is not a Claude session file (`…/<id>.jsonl`, run by claude) cannot be forked: say so, ask nothing of the host.
    const transcript = String(record.labels?.["claude.transcript"] ?? "");
    if (programOf(record) !== "claude" || !sessionId(transcript)) {
      toast(NOT_CLAUDE(transcript || row?.program || address), { error: true });
      return;
    }
    setBusy(true);
    const r = await call.api.fork(call.token, { requestId: requestId(), address, ...(message.trim() ? { message: message.trim() } : {}) });
    if (r.ok) {
      closeAllSheets();
      navigate(terminalHref(machineId, r.data.terminal));
      return;
    }
    const tab = r.status === 504 && typeof (r.body as { terminal?: unknown } | undefined)?.terminal === "string" ? (r.body as { terminal: string }).terminal : null;
    toast(r.status === 504 ? FORK_TIMEOUT : r.error, {
      error: true,
      ...(tab ? { action: { label: "Open the new tab", run: () => { closeAllSheets(); navigate(terminalHref(machineId, tab)); } } } : {}),
    });
    if (tab) closeAllSheets(); else setBusy(false);
  };

  return (
    <Sheet label="Fork this chat" onClose={closeSheet}>
      <h2>Fork this chat</h2>
      <div class="as-line" data-testid="fork-chat">
        {row ? <StatusMark group={row.group} seed={address} /> : null}
        <b>{title}</b>
        {row ? <span class={`as-pill ${row.group}`}>{row.status}</span> : null}
      </div>
      {place ? <div class="as-line">{place}</div> : null}
      {summary?.contextText ? <div class="as-line muted">{summary.contextText}</div> : null}
      <p class="muted">{FORK_SENTENCE}</p>
      <label class="field">
        <span>First message for the fork <span style="font-weight: 400">(optional)</span></span>
        <textarea value={message} placeholder="What should the fork do first?" onInput={(e) => setMessage((e.target as HTMLTextAreaElement).value)} />
      </label>
      <p class="muted" data-testid="fork-name">The tab is named “{tabName}” and shows on {computer} too.</p>
      <button class="btn primary block" disabled={busy || !call} onClick={() => void fork()}>{busy ? "Forking…" : "Fork"}</button>
    </Sheet>
  );
}

export function openForkSheet(ids: ForkIds): void {
  openSheet(<ForkSheet ids={ids} />);
}
