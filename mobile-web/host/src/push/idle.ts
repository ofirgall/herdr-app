import type { CommandRunner } from "../runner.ts";

/**
 * How long this computer has had no keyboard or mouse input, in ms, or null when it can't tell.
 * macOS: IOHIDSystem's HIDIdleTime (ns). Linux: `xprintidle` (X11), else GNOME's idle monitor
 * (Wayland). A null makes the notifier send as if nobody were at the computer.
 */
export function idleReader(run: CommandRunner, platform: NodeJS.Platform = process.platform): () => Promise<number | null> {
  return async () => {
    if (platform === "darwin") {
      const r = await run("ioreg", ["-c", "IOHIDSystem", "-d", "4"], { timeoutMs: 3000 });
      const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(r.stdout);
      return r.code === 0 && m ? Math.floor(Number(m[1]) / 1e6) : null;
    }
    if (platform === "linux") {
      const x = await run("xprintidle", [], { timeoutMs: 3000 });
      if (x.code === 0 && /^\d+\s*$/.test(x.stdout)) return Number(x.stdout.trim());
      const g = await run("gdbus", ["call", "--session", "--dest", "org.gnome.Mutter.IdleMonitor", "--object-path", "/org/gnome/Mutter/IdleMonitor/Core", "--method", "org.gnome.Mutter.IdleMonitor.GetIdletime"], { timeoutMs: 3000 });
      const m = /\(uint64 (\d+),\)/.exec(g.stdout);
      return g.code === 0 && m ? Number(m[1]) : null;
    }
    return null;
  };
}
