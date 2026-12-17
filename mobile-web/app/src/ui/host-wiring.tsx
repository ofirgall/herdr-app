/**
 * Feeds the paired host's facts into the screens' shared inputs: `gitSource` (branch, ahead/behind, PR
 * lookups), `activity` (subagent and shell lines) and `treeHost` (creating rows, watched commands).
 * Renders nothing. Without a host store it touches none of them (demo mode sets its own `gitSource`);
 * when the host's facts are dropped (unpaired, 404, or down past 60 s) the inputs it set go back to unset.
 */
import { batch } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { buildActivity, buildGitSource, buildTreeHost, type FeedSession } from "../host/tree-feed";
import { setActivity } from "./rows/activity";
import { gitSource, treeHost } from "./git";
import { useSubscription } from "./hooks";
import { useServices } from "./services";
import { useHostData } from "./use-host";

export function HostWiring() {
  const { machines } = useServices();
  const data = useHostData();
  useSubscription(machines);
  const sessions: FeedSession[] = machines.list();
  // Reading the signals redraws this component when a fact changes.
  const loaded = data?.loaded.value;
  const agents = data?.agents.value;
  const places = data?.places.value;
  const creates = data?.creates.value;
  const jobs = data?.jobs.value;
  const watches = data?.watches.value;
  const set = useRef(new Set<string>());
  const wired = useRef(false);
  const layouts = sessions.map((s) => s.state.layout);
  useEffect(() => {
    if (!data || !loaded) {
      // Unpaired, or the host's facts were dropped: forget what it said.
      if (!wired.current) return;
      wired.current = false;
      batch(() => {
        gitSource.value = undefined;
        treeHost.value = undefined;
        for (const k of set.current) { const at = k.indexOf("/"); setActivity(k.slice(0, at), k.slice(at + 1), []); }
        set.current = new Set();
      });
      return;
    }
    if (!agents || !places || !creates || !jobs || !watches) return;
    wired.current = true;
    const feeds = buildActivity(agents, sessions);
    batch(() => {
      gitSource.value = buildGitSource({ agents, places }, sessions);
      treeHost.value = buildTreeHost({ creates, jobs, watches }, sessions, Date.now());
      const now = new Set<string>();
      for (const f of feeds) { setActivity(f.machineId, f.address, f.lines); now.add(`${f.machineId}/${f.address}`); }
      for (const k of set.current) if (!now.has(k)) { const at = k.indexOf("/"); setActivity(k.slice(0, at), k.slice(at + 1), []); }
      set.current = now;
    });
  }, [data, loaded, agents, places, creates, jobs, watches, ...layouts]);
  return null;
}
