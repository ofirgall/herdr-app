/**
 * Pushes for ez create jobs (spec push-notifications "ez create jobs"): "<name> is ready" /
 * "Its space is open on <machine>." and "Couldn't create <name>" / ez's error. Devices with `ezJobs` on get them
 * (the notifier's `deliver("ez-job", …)` checks the preference). Tag `ez/<id>`. EzJobs reports a job once and never
 * the ones that ended before the host first looked, so old jobs make no push.
 *
 * The push module registers its notifier here (`registerJobNotifier`); the data feature `jobPushFeature`
 * (data/features.ts, after ezJobsFeature and createsFeature) subscribes to the jobs. Without a registered
 * notifier (pushes turned off) nothing is sent.
 */
import { basename } from "node:path";
import type { Host } from "../host.ts";
import { createsFor } from "../data/actions/creates.ts";
import { ezJobsOf, type JobDone, type JobFailed } from "../data/ez-jobs.ts";
import type { DataFeature } from "../data/features.ts";
import type { Notifier } from "./notifier.ts";
import { truncate } from "./notifier.ts";

export type JobNotifier = Pick<Notifier, "deliver" | "atComputer">;

const notifiers = new WeakMap<Host, JobNotifier>();
export const registerJobNotifier = (host: Host, notifier: JobNotifier): void => { notifiers.set(host, notifier); };

export const jobPushFeature: DataFeature = (ctx) => {
  const { host } = ctx;
  const jobs = ezJobsOf(host);
  if (!jobs) return;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let stopped = false;

  /** Waits while someone is at the computer (as the other pushes do), then delivers. */
  async function send(job: { id: string }, build: Parameters<Notifier["deliver"]>[1]): Promise<void> {
    const notifier = notifiers.get(host);
    if (!notifier || stopped) return;
    const wait = await notifier.atComputer();
    if (stopped) return;
    if (wait > 0) {
      const t = setTimeout(() => { timers.delete(t); void send(job, build); }, wait);
      t.unref?.();
      timers.add(t);
      return;
    }
    await notifier.deliver("ez-job", build, "normal", `ez/${job.id}`);
  }

  const machine = () => ctx.exec.thisMachine;

  const offDone = jobs.onJobDone((job: JobDone) => {
    const made = createsFor(host)?.find(job); // read now: the record is the one the host made
    const name = job.name ?? made?.branch ?? basename(job.path.replace(/\/+$/, "")) ?? "the project";
    const u = made ? `/#/space/${encodeURIComponent(machine())}/${encodeURIComponent(made.space)}` : "/#/spaces";
    void send(job, (prefs, n) => prefs.hideText
      ? { t: "A project is ready", b: "", u, tag: `ez/${job.id}`, n }
      : { t: `${name} is ready`, b: `Its space is open on ${machine()}.`, u, tag: `ez/${job.id}`, n });
  });

  const offFailed = jobs.onJobFailed((job: JobFailed) => {
    const name = job.name ?? createsFor(host)?.find(job)?.branch ?? (job.repoPath ? basename(job.repoPath) : "the project");
    const u = "/#/inbox";
    void send(job, (prefs, n) => prefs.hideText
      ? { t: "A project couldn't be created", b: "", u, tag: `ez/${job.id}`, n }
      : { t: `Couldn't create ${name}`, b: truncate(job.error || "The ez job failed."), u, tag: `ez/${job.id}`, n });
  });

  host.onStopping(() => { stopped = true; offDone(); offFailed(); for (const t of timers) clearTimeout(t); timers.clear(); });
};
