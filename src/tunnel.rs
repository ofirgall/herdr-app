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
    /// `host`: the name to dial there; `named`: the host as the URL names it (what the
    /// server expects in Host); `http`: plain HTTP, whose requests can be rewritten.
    pub fn open(core: Arc<Core>, machine: String, host: String, named: String, port: u16, http: bool) -> std::io::Result<Self> {
        // The same port as there, when it's free here: the page's URL, its Host header,
        // cookies and origin stay exactly what that machine's own window would use.
        let listener = TcpListener::bind(("127.0.0.1", port)).or_else(|_| TcpListener::bind(("127.0.0.1", 0)))?;
        let local = listener.local_addr()?.port();
        // Elsewhere (this machine runs something on that port too): requests carry this
        // port, which a server guarding its Host (dev servers, mdp) refuses. Plain HTTP
        // gets its Host and Origin put back to the server's own.
        let fix = (local != port && http).then(|| HostFix::new(&named, local, port));
        let stop = Arc::new(AtomicBool::new(false));
        let route: Arc<Mutex<Option<Route>>> = Arc::default();
        let stopping = stop.clone();
        std::thread::Builder::new().name(format!("tunnel-{machine}-{port}")).spawn(move || {
            for conn in listener.incoming() {
                if stopping.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(conn) = conn else { continue };
                let (core, machine, host, route, fix) = (core.clone(), machine.clone(), host.clone(), route.clone(), fix.clone());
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
                    if let Err(e) = pipe(conn, r.command(&bridge(&host, port)), fix) {
                        tracing::warn!("tunnel to {machine}:{port}: {e}");
                    }
                });
            }
        })?;
        Ok(Self { local, stop })
    }
}

/// Joins a connection to a child's stdin/stdout until either side ends.
fn pipe(conn: TcpStream, mut cmd: Command, fix: Option<HostFix>) -> std::io::Result<()> {
    let mut child: Child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
    let mut to = child.stdin.take().unwrap();
    let mut from = child.stdout.take().unwrap();
    // What the transport says when it fails (ssh can't log in, no bridge there) goes to
    // the log: the page would only show it can't load.
    let mut err = child.stderr.take().unwrap();
    let errors = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = err.read_to_string(&mut text);
        text
    });
    let mut up = conn.try_clone()?;
    let mut down = conn;
    let writer = std::thread::spawn(move || {
        match fix {
            None => {
                let _ = std::io::copy(&mut up, &mut to);
            }
            Some(mut fix) => {
                let mut buf = [0u8; 65536];
                while let Ok(n) = up.read(&mut buf) {
                    if n == 0 || to.write_all(&fix.feed(&buf[..n])).is_err() {
                        break;
                    }
                }
            }
        }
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
    let status = child.wait();
    let _ = writer.join();
    let text = errors.join().unwrap_or_default();
    let text = text.trim();
    if !text.is_empty() && status.is_ok_and(|s| !s.success()) {
        tracing::warn!("tunnel transport: {text}");
    }
    Ok(())
}

/// Rewrites each HTTP request's Host, Origin and Referer from this side's port to
/// the server's (`localhost:52344` → `localhost:3000`), passing bodies untouched. An
/// upgrade (WebSocket) or a chunked body ends the rewriting for that connection.
#[derive(Clone)]
pub struct HostFix {
    pairs: Vec<(Vec<u8>, Vec<u8>)>,
    head: Vec<u8>,
    mode: Mode,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Mode {
    Head,
    Body(usize),
    Raw,
}

impl HostFix {
    pub fn new(named: &str, local: u16, port: u16) -> Self {
        let mut hosts = vec![named.to_owned(), "localhost".into(), "127.0.0.1".into()];
        hosts.dedup();
        let pairs = hosts.iter().map(|h| (format!("{h}:{local}").into_bytes(), format!("{h}:{port}").into_bytes())).collect();
        Self { pairs, head: Vec::new(), mode: Mode::Head }
    }

    /// The next bytes from the page, as the server is to see them.
    pub fn feed(&mut self, mut data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(data.len() + 16);
        while !data.is_empty() {
            match self.mode {
                Mode::Raw => {
                    out.extend_from_slice(data);
                    break;
                }
                Mode::Body(n) => {
                    let take = n.min(data.len());
                    out.extend_from_slice(&data[..take]);
                    data = &data[take..];
                    self.mode = if n == take { Mode::Head } else { Mode::Body(n - take) };
                }
                Mode::Head => {
                    // the end of the head may straddle two reads: look from a little before
                    let from = self.head.len().saturating_sub(3);
                    self.head.extend_from_slice(data);
                    data = &[];
                    let Some(end) = find(&self.head[from..], b"\r\n\r\n").map(|i| from + i + 4) else {
                        if self.head.len() > 64 * 1024 {
                            out.append(&mut self.head);
                            self.mode = Mode::Raw;
                        }
                        break;
                    };
                    let rest = self.head.split_off(end);
                    let head = std::mem::take(&mut self.head);
                    let (head, mode) = self.rewrite(&head);
                    out.extend_from_slice(&head);
                    self.mode = mode;
                    // what came after this head: its body, or the next request
                    let tail = self.feed(&rest);
                    out.extend_from_slice(&tail);
                }
            }
        }
        out
    }

    fn rewrite(&self, head: &[u8]) -> (Vec<u8>, Mode) {
        let mut out = Vec::with_capacity(head.len());
        let mut mode = Mode::Head;
        for line in head.split_inclusive(|b| *b == b'\n') {
            let lower = line.to_ascii_lowercase();
            let named = |h: &[u8]| lower.starts_with(h);
            if named(b"host:") || named(b"origin:") || named(b"referer:") {
                let mut line = line.to_vec();
                for (from, to) in &self.pairs {
                    if let Some(i) = find(&line, from) {
                        line.splice(i..i + from.len(), to.iter().copied());
                        break;
                    }
                }
                out.extend_from_slice(&line);
                continue;
            }
            if named(b"content-length:") {
                let n = std::str::from_utf8(&line[15..]).ok().and_then(|v| v.trim().parse::<usize>().ok()).unwrap_or(0);
                if n > 0 && mode == Mode::Head {
                    mode = Mode::Body(n);
                }
            } else if named(b"upgrade:") || (named(b"transfer-encoding:") && find(&lower, b"chunked").is_some()) {
                mode = Mode::Raw;
            }
            out.extend_from_slice(line);
        }
        if find(&out, b"\r\n").is_none() {
            mode = Mode::Raw;
        }
        (out, mode)
    }
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// The URL with another port (the tunnel's), host and all else as given.
pub fn with_port(url: &str, local: u16) -> String {
    let Some((scheme, rest)) = url.split_once("://") else { return url.to_owned() };
    let path = &rest[rest.find(['/', '?', '#']).unwrap_or(rest.len())..];
    format!("{scheme}://{}:{local}{path}", named_host(url))
}

/// The host as a URL names it (`127.0.0.1`, `localhost`, `[::1]`).
pub fn named_host(url: &str) -> String {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let authority = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
    if authority.starts_with('[') {
        return authority[..authority.find(']').map_or(authority.len(), |i| i + 1)].to_owned();
    }
    authority.rsplit_once(':').map_or(authority, |(h, _)| h).to_owned()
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
    fn requests_carry_the_servers_own_host() {
        let mut fix = HostFix::new("127.0.0.1", 52344, 7357);
        let req = b"GET /f/a?k=1 HTTP/1.1\r\nHost: 127.0.0.1:52344\r\nOrigin: http://127.0.0.1:52344\r\nAccept: */*\r\n\r\n";
        let out = fix.feed(req);
        assert_eq!(String::from_utf8(out).unwrap(), "GET /f/a?k=1 HTTP/1.1\r\nHost: 127.0.0.1:7357\r\nOrigin: http://127.0.0.1:7357\r\nAccept: */*\r\n\r\n");
        // split across reads, a body that mentions the port stays as sent, then the next request
        let post = b"POST /api HTTP/1.1\r\nHost: localhost:52344\r\nContent-Length: 15\r\n\r\nlocalhost:52344GET / HTTP/1.1\r\nHost: localhost:52344\r\n\r\n";
        let mut out = Vec::new();
        for chunk in post.chunks(7) {
            out.extend(fix.feed(chunk));
        }
        assert_eq!(
            String::from_utf8(out).unwrap(),
            "POST /api HTTP/1.1\r\nHost: localhost:7357\r\nContent-Length: 15\r\n\r\nlocalhost:52344GET / HTTP/1.1\r\nHost: localhost:7357\r\n\r\n"
        );
        // a WebSocket: its handshake rewritten, its frames left alone
        let mut ws = HostFix::new("localhost", 1, 2);
        let up = ws.feed(b"GET /ws HTTP/1.1\r\nHost: localhost:1\r\nUpgrade: websocket\r\n\r\n\x81\x05Host: localhost:1");
        assert!(String::from_utf8_lossy(&up).ends_with("Host: localhost:1"));
        assert!(String::from_utf8_lossy(&up).starts_with("GET /ws HTTP/1.1\r\nHost: localhost:2\r\n"));
    }

    #[test]
    fn urls_keep_their_host_on_the_tunnels_port() {
        assert_eq!(with_port("http://127.0.0.1:7357/f/x?k=1", 52344), "http://127.0.0.1:52344/f/x?k=1");
        assert_eq!(with_port("http://localhost/", 9), "http://localhost:9/");
        assert_eq!(with_port("http://[::1]:3000/a", 9), "http://[::1]:9/a");
        assert_eq!(named_host("http://127.0.0.1:7357/f"), "127.0.0.1");
        assert_eq!(named_host("http://[::1]:3000/"), "[::1]");
        assert_eq!(named_host("http://localhost"), "localhost");
    }

    #[test]
    fn the_tunnel_takes_the_same_port_when_free() {
        let free = TcpListener::bind(("127.0.0.1", 0)).unwrap().local_addr().unwrap().port();
        let t = Tunnel::open(crate::hc::offline(), "m".into(), "localhost".into(), "localhost".into(), free, true).unwrap();
        assert_eq!(t.local, free);
        // taken (as here, by that tunnel): another port
        let t2 = Tunnel::open(crate::hc::offline(), "m".into(), "localhost".into(), "localhost".into(), free, true).unwrap();
        assert_ne!(t2.local, free);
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
                std::thread::spawn(move || pipe(c.unwrap(), route.command(&bridge("localhost", port)), None).unwrap());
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
