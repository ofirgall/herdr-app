//! A port on another machine, reached from this one: a web pane in a space on
//! `vps` that names `http://localhost:3000` means vps's port 3000, as it would
//! at vps's own window. The tunnel listens on a free local port; each
//! connection runs the machine's own transport (ssh, or its `--via` command)
//! with a small bridge there that joins stdin/stdout to the port.

use crate::hc::Core;
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// How the core reaches a machine (from `machine.list`).
#[derive(Clone, Debug, PartialEq)]
pub struct Route {
    pub target: String,
    pub via: bool,
}

impl Route {
    pub fn of(listing: &Value, machine: &str) -> Option<Self> {
        let m = listing["machines"].as_array()?.iter().find(|m| m["name"] == machine)?;
        Some(Self { target: m["target"].as_str()?.to_owned(), via: m["via"] == true })
    }

    /// The command that runs `line` there, its stdin and stdout passed both ways.
    pub fn command(&self, line: &str) -> Command {
        if self.via {
            // The target is a shell line that takes the remote line as its last argument (as hc runs it).
            #[cfg(unix)]
            {
                let mut c = crate::spawn::command("sh");
                c.args(["-c", &format!("{} \"$1\"", self.target), "sh", line]);
                c
            }
            #[cfg(not(unix))]
            {
                let mut c = crate::spawn::command("cmd");
                c.args(["/C", &format!("{} \"{}\"", self.target, line.replace('"', "\\\""))]);
                c
            }
        } else {
            let (host, port) = split_port(&self.target);
            let mut c = crate::spawn::command("ssh");
            c.args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"]);
            // One ssh connection for all of a page's requests: each request is a new channel on it.
            #[cfg(unix)]
            {
                let dir = crate::mods::home().join(".tunnels");
                let _ = std::fs::create_dir_all(&dir);
                c.args(["-o", "ControlMaster=auto", "-o", "ControlPersist=120"]);
                c.arg("-o").arg(format!("ControlPath={}/%C", dir.display()));
            }
            if let Some(port) = port {
                c.args(["-p", port]);
            }
            c.arg(host).arg("--").arg(line);
            c
        }
    }
}

/// `can@10.0.0.7:2222` → (`can@10.0.0.7`, `2222`); a bare IPv6 address keeps its colons.
fn split_port(target: &str) -> (&str, Option<&str>) {
    match target.rsplit_once(':') {
        Some((host, port)) if !host.contains(':') && !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => (host, Some(port)),
        _ => (target, None),
    }
}

/// The line run there: joins stdin/stdout to `host`:`port` with whatever the
/// machine has (python3, nc, bash). `host` is resolved there, as that machine's
/// browser would (`localhost` may be ::1: a dev server bound there alone is
/// still found). Single-quoted for sh, bash, zsh and fish alike.
pub fn bridge(host: &str, port: u16) -> String {
    // only names loopback() accepts reach here: no quoting needed
    debug_assert!(host.bytes().all(|b| b.is_ascii_alphanumeric() || b".:".contains(&b)));
    let py = "import socket,sys,threading;s=socket.create_connection((sys.argv[1],int(sys.argv[2])));\
i=sys.stdin.buffer.raw;o=sys.stdout.buffer;\
up=lambda:([s.sendall(b) for b in iter(lambda:i.read(65536),bytes())],s.shutdown(1));\
threading.Thread(target=up,daemon=True).start();\
[(o.write(b),o.flush()) for b in iter(lambda:s.recv(65536),bytes())]";
    let script = format!(
        "h={host}; p={port}; if command -v python3 >/dev/null 2>&1; then exec python3 -c \"{py}\" $h $p; \
elif command -v nc >/dev/null 2>&1; then exec nc $h $p; \
else exec bash -c \"exec 3<>/dev/tcp/$h/$p; cat <&3 & exec cat >&3\"; fi"
    );
    debug_assert!(!script.contains('\''));
    format!("sh -c '{script}'")
}

/// A local port that leads to `port` on a machine. Closes when dropped.
pub struct Tunnel {
    pub local: u16,
    stop: Arc<AtomicBool>,
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        // Wake the accept loop so it sees the stop.
        let _ = TcpStream::connect_timeout(&([127, 0, 0, 1], self.local).into(), Duration::from_millis(200));
    }
}

impl Tunnel {
    pub fn open(core: Arc<Core>, machine: String, host: String, port: u16) -> std::io::Result<Self> {
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        let local = listener.local_addr()?.port();
        let stop = Arc::new(AtomicBool::new(false));
        let route: Arc<Mutex<Option<Route>>> = Arc::default();
        let stopping = stop.clone();
        std::thread::Builder::new().name(format!("tunnel-{machine}-{port}")).spawn(move || {
            for conn in listener.incoming() {
                if stopping.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(conn) = conn else { continue };
                let (core, machine, host, route) = (core.clone(), machine.clone(), host.clone(), route.clone());
                let _ = std::thread::Builder::new().name("tunnel-conn".into()).spawn(move || {
                    let found = route.lock().unwrap().clone();
                    let found = found.or_else(|| {
                        let listing = core.call_timeout("machine.list", json!({}), Duration::from_secs(5)).ok()?;
                        let r = Route::of(&listing, &machine)?;
                        *route.lock().unwrap() = Some(r.clone());
                        Some(r)
                    });
                    let Some(r) = found else {
                        tracing::warn!("tunnel: no machine {machine:?} in the core's list");
                        return;
                    };
                    if let Err(e) = pipe(conn, r.command(&bridge(&host, port))) {
                        tracing::warn!("tunnel to {machine}:{port}: {e}");
                    }
                });
            }
        })?;
        Ok(Self { local, stop })
    }
}

/// Joins a connection to a child's stdin/stdout until either side ends.
fn pipe(conn: TcpStream, mut cmd: Command) -> std::io::Result<()> {
    let mut child: Child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let mut to = child.stdin.take().unwrap();
    let mut from = child.stdout.take().unwrap();
    let mut up = conn.try_clone()?;
    let mut down = conn;
    let writer = std::thread::spawn(move || {
        let _ = std::io::copy(&mut up, &mut to);
        // the page is done sending: let the far side see EOF
        drop(to);
    });
    let mut buf = [0u8; 65536];
    loop {
        match from.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if down.write_all(&buf[..n]).is_err() {
                    break;
                }
            }
        }
    }
    let _ = down.shutdown(Shutdown::Both);
    let _ = child.kill();
    let _ = child.wait();
    let _ = writer.join();
    Ok(())
}

/// `http://localhost:3000/x?y` → (`http`, `localhost`, 3000, `/x?y`): a URL that
/// names this machine's own port, which on another machine's space means that
/// machine's. The host is the name to dial there (`[::1]` as `::1`).
pub fn loopback(url: &str) -> Option<(&str, &str, u16, &str)> {
    let (scheme, rest) = url.split_once("://")?;
    if scheme != "http" && scheme != "https" && scheme != "ws" && scheme != "wss" {
        return None;
    }
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, path) = rest.split_at(end);
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if p.bytes().all(|b| b.is_ascii_digit()) && !p.is_empty() => (h, p.parse().ok()?),
        _ => (authority, if scheme.ends_with('s') { 443 } else { 80 }),
    };
    let dial = match host {
        "localhost" | "0.0.0.0" => "localhost",
        "127.0.0.1" => "127.0.0.1",
        "[::1]" => "::1",
        _ => return None,
    };
    Some((scheme, dial, port, path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_urls() {
        assert_eq!(loopback("http://localhost:3000/a?b#c"), Some(("http", "localhost", 3000, "/a?b#c")));
        assert_eq!(loopback("http://127.0.0.1:8080"), Some(("http", "127.0.0.1", 8080, "")));
        assert_eq!(loopback("http://[::1]:8080/"), Some(("http", "::1", 8080, "/")));
        assert_eq!(loopback("https://localhost/x"), Some(("https", "localhost", 443, "/x")));
        assert_eq!(loopback("http://example.com:3000/"), None);
        assert_eq!(loopback("/tmp/x.html"), None);
        assert_eq!(loopback("file:///tmp/x.html"), None);
    }

    #[test]
    fn ssh_targets() {
        assert_eq!(split_port("vps"), ("vps", None));
        assert_eq!(split_port("can@10.0.0.7:2222"), ("can@10.0.0.7", Some("2222")));
        assert_eq!(split_port("fe80::1"), ("fe80::1", None));
    }

    #[test]
    fn routes_from_the_listing() {
        let listing = json!({"machines":[{"name":"vps","target":"can@vps","via":false},{"name":"box","target":"sh -c","via":true}]});
        assert_eq!(Route::of(&listing, "vps"), Some(Route { target: "can@vps".into(), via: false }));
        assert_eq!(Route::of(&listing, "box"), Some(Route { target: "sh -c".into(), via: true }));
        assert_eq!(Route::of(&listing, "nope"), None);
    }

    /// The bridge, run by a via route on this machine, reaches a local server.
    #[cfg(unix)]
    #[test]
    fn a_tunnel_carries_http_both_ways() {
        // bound to ::1 alone, as Vite on newer Node: "localhost" must still find it
        let server = TcpListener::bind(("::1", 0)).or_else(|_| TcpListener::bind(("127.0.0.1", 0))).unwrap();
        let port = server.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for c in server.incoming().take(2) {
                let mut c = c.unwrap();
                let mut buf = [0u8; 1024];
                let n = c.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let body = if req.starts_with("GET /hello") { "far side" } else { "?" };
                write!(c, "HTTP/1.0 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let local = listener.local_addr().unwrap().port();
        let route = Route { target: "sh -c".into(), via: true };
        std::thread::spawn(move || {
            for c in listener.incoming().take(2) {
                let route = route.clone();
                std::thread::spawn(move || pipe(c.unwrap(), route.command(&bridge("localhost", port))).unwrap());
            }
        });
        for _ in 0..2 {
            let mut c = TcpStream::connect(("127.0.0.1", local)).unwrap();
            c.write_all(b"GET /hello HTTP/1.0\r\n\r\n").unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            assert!(out.ends_with("far side"), "{out}");
        }
    }
}
