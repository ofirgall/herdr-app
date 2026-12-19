/**
 * The data features (agent insight, project data, actions, ...). Each is one function that
 * registers what it serves through the `DataContext`. After the data module landed this is the
 * only shared file: a feature adds ONE import and ONE array entry here, nothing else.
 *
 *   import { agentsFeature } from "./agents.ts";   ...   features = [agentsFeature, ...]
 */
import { agentsFeature } from "./agents.ts";
import { gitFeature } from "./git.ts";
import { ezFeature } from "./ez.ts";
import { ezJobsFeature } from "./ez-jobs.ts";
import { newSpaceOptionsFeature } from "./new-space-options.ts";
import { worktreesFeature } from "./worktrees.ts";
import { chatsFeature } from "./chats.ts";
import { prPollerFeature } from "./pr-poller.ts";
import { agentFeature } from "./actions/agent.ts";
import { forkFeature } from "./actions/fork.ts";
import { watchFeature } from "./notify-watch.ts";
import { createsFeature } from "./actions/creates.ts";
import { newSpaceFeature } from "./actions/new-space.ts";
import { resumeFeature } from "./actions/resume.ts";
import { jobPushFeature } from "../push/jobs.ts";
import { mdpFeature } from "../mdp/index.ts";
import type { MdpLinks } from "../mdp/link.ts";
import type { Host } from "../host.ts";
import type { ApiHandler, RawHandler } from "../router.ts";
import type { Activation } from "./activation.ts";
import type { ExecSeam } from "./exec.ts";
import type { DataHub } from "./hub.ts";
import type { DataTools } from "./tools.ts";

export interface DataContext {
  host: Host;
  hub: DataHub;
  /** Exec seam: local runner here, core `machine.exec` for a remote machine (data/exec.ts). */
  exec: ExecSeam;
  /** Tool detection (data/tools.ts). */
  tools: DataTools;
  /** A device-authenticated route (fail closed). */
  addRoute(method: string, path: string | RegExp, handler: ApiHandler): void;
  /** A device-authenticated route that writes its own response (a pass-through). */
  addRawRoute(method: string, path: string | RegExp, handler: RawHandler, opts?: { rawBody?: boolean }): void;
  /** The viewer daemon links of every machine (mdp/link.ts). */
  mdp: MdpLinks;
  /** Declares an action this host serves; the snapshot's `actions` is exactly these, in order. */
  addAction(name: string): void;
  /** Runs when the first event stream opens (trackers start). Runs at once if a stream is already open. */
  onActivate(fn: () => void | Promise<void>): void;
  /** Runs 60 s after the last stream closed, and at shutdown (trackers stop). */
  onDeactivate(fn: () => void | Promise<void>): void;
}

export type DataFeature = (ctx: DataContext) => void | Promise<void>;

export const features: DataFeature[] = [
  agentsFeature,
  gitFeature,
  ezFeature,
  ezJobsFeature,
  createsFeature,
  jobPushFeature,
  newSpaceOptionsFeature,
  worktreesFeature,
  chatsFeature,
  prPollerFeature,
  newSpaceFeature,
  agentFeature,
  forkFeature,
  resumeFeature,
  watchFeature,
  mdpFeature,
];
