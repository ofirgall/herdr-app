import type { ChildProcess } from "node:child_process";
import { Duplex } from "node:stream";
import { connect, type Socket } from "node:net";

/** The stdin and stdout of a bridge process as one socket-like stream; closing it kills the process. */
export function childDuplex(child: ChildProcess, onStderr?: (text: string) => void): Duplex {
  const d = new Duplex({
    read() { child.stdout?.resume(); },
    write(chunk, _enc, cb) {
      if (!child.stdin || child.stdin.destroyed || !child.stdin.writable) return cb(new Error("the bridge closed"));
      child.stdin.write(chunk, (e) => cb(e ?? null));
    },
    final(cb) { child.stdin?.end(); cb(); },
    destroy(err, cb) {
      try { child.kill(); } catch { /* already gone */ }
      cb(err);
    },
  });
  child.stdout?.on("data", (b: Buffer) => { if (!d.push(b)) child.stdout?.pause(); });
  child.stdout?.on("end", () => d.push(null));
  child.stderr?.on("data", (b: Buffer) => onStderr?.(b.toString("utf8")));
  child.stdin?.on("error", () => {});
  child.on("error", (e) => d.destroy(e));
  // A bridge that exits without a byte (ssh could not connect) must fail the request, not hang it.
  child.on("close", (code) => { if (!d.destroyed) { d.push(null); if (code) d.emit("bridge-exit", code); } });
  // What http.ClientRequest may call on a socket.
  const noop = () => d;
  Object.assign(d, { setNoDelay: noop, setKeepAlive: noop, setTimeout: noop, ref: noop, unref: noop });
  return d;
}

/** A TCP connection to a port on this computer, by the name the page's url used. */
export function dialLocal(host: string, port: number): Socket {
  const s = connect({ host, port });
  s.setNoDelay(true);
  return s;
}
