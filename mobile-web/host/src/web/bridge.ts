/**
 * Reaching `localhost` of another machine: the machine's own transport from `machine.list`
 * (an ssh target, or a `--via` command line) runs a small bridge there that joins its stdin
 * and stdout to a TCP port. Same as the desktop app's `src/tunnel.rs` (`Route::command`, `bridge`).
 */

export interface MachineRoute {
  /** `user@host[:port]` for ssh, or the shell line of a `--via` command. */
  target: string;
  via: boolean;
}

/**
 * The script that runs on the machine: the first of python3, nc or bash /dev/tcp that exists.
 * `host` is resolved there, as that machine's browser would. Single-quoted for sh, bash, zsh and fish alike.
 * Keep it identical to `bridge()` in src/tunnel.rs.
 */
export function bridge(host: string, port: number): string {
  if (!/^[A-Za-z0-9.:]+$/.test(host)) throw new Error(`not a loopback name: ${host}`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`bad port: ${port}`);
  const py =
    "import socket,sys,threading;s=socket.create_connection((sys.argv[1],int(sys.argv[2])));" +
    "i=sys.stdin.buffer.raw;o=sys.stdout.buffer;" +
    "up=lambda:([s.sendall(b) for b in iter(lambda:i.read(65536),bytes())],s.shutdown(1));" +
    "threading.Thread(target=up,daemon=True).start();" +
    "[(o.write(b),o.flush()) for b in iter(lambda:s.recv(65536),bytes())]";
  const script =
    `h=${host}; p=${port}; if command -v python3 >/dev/null 2>&1; then exec python3 -c "${py}" $h $p; ` +
    `elif command -v nc >/dev/null 2>&1; then exec nc $h $p; ` +
    `else exec bash -c "exec 3<>/dev/tcp/$h/$p; cat <&3 & exec cat >&3"; fi`;
  return `sh -c '${script}'`;
}

/** `can@10.0.0.7:2222` -> [`can@10.0.0.7`, `2222`]; a bare IPv6 address keeps its colons (tunnel.rs `split_port`). */
export function splitPort(target: string): [string, string | null] {
  const i = target.lastIndexOf(":");
  if (i < 0) return [target, null];
  const host = target.slice(0, i);
  const port = target.slice(i + 1);
  return !host.includes(":") && /^\d+$/.test(port) ? [host, port] : [target, null];
}

/** The command and arguments that run `line` on the machine with stdin and stdout passed both ways. */
export function routeCommand(route: MachineRoute, line: string, controlDir?: string): { cmd: string; args: string[] } {
  if (route.via) return { cmd: "sh", args: ["-c", `${route.target} "$1"`, "sh", line] };
  const [host, port] = splitPort(route.target);
  const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"];
  // One ssh connection for all of a page's requests: each request is a new channel on it.
  if (controlDir) args.push("-o", "ControlMaster=auto", "-o", "ControlPersist=120", "-o", `ControlPath=${controlDir}/%C`);
  if (port) args.push("-p", port);
  args.push(host, "--", line);
  return { cmd: "ssh", args };
}
