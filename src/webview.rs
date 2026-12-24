//! Web panes: a `@web` mod block shows a page in the system's web view
//! (WKWebView on macOS, WebView2 on Windows), laid over the pane as a native
//! child view. `props.url` names the page: http(s), or a file (a path or a
//! file:// URL), which is served through the `herdrfile` scheme so the page
//! can load the files beside it. Elsewhere the pane offers to open the page in
//! the browser.
//!
//! A pane in a space on another machine shows that machine's pages, as its
//! own window would: a file is read there (through its core), and a URL that
//! names localhost reaches that machine's port through a tunnel (see
//! `crate::tunnel`).
//!
//! A native view draws above everything GPUI draws, so while an overlay (picker,
//! popup, toast) or a mod's card is open the pane shows a still of its page
//! instead, and the view hides when its pane is not on screen.

use gpui::*;
use serde_json::Value;
use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;

/// Where a pane's page lives: this machine, or the machine its space is on.
#[derive(Clone)]
pub struct Origin {
    pub machine: Option<String>,
    pub core: Arc<crate::hc::Core>,
}

pub const MOD: &str = "@web";

/// The page a pane's props name, as given.
pub fn url_of(props: &Value) -> String {
    props.get("url").or_else(|| props.get("path")).and_then(Value::as_str).unwrap_or("about:blank").to_owned()
}

/// The path the url names on its machine, if it names one: on another machine,
/// `~/x` stays `~/x` (that machine's home, not this one's).
fn path_on(url: &str, remote: bool) -> Option<String> {
    if remote && (url == "~" || url.starts_with("~/")) {
        return Some(url.to_owned());
    }
    local_path(url)
}

/// A local path the url names, if it names one.
pub fn local_path(url: &str) -> Option<String> {
    if let Some(rest) = url.strip_prefix("file://") {
        let path = rest.strip_prefix("localhost").unwrap_or(rest);
        return Some(percent_decode(path));
    }
    if url.starts_with('/') {
        return Some(url.to_owned());
    }
    if let Some(rest) = url.strip_prefix("~/") {
        return std::env::var("HOME").ok().map(|h| format!("{h}/{rest}"));
    }
    None
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or(""), 16)
        {
            out.push(v);
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The url to open in a real browser: files as file:// URLs.
pub fn browser_url(url: &str) -> String {
    if url.starts_with("file://") {
        return url.to_owned();
    }
    match local_path(url) {
        Some(p) => format!("file://{}", p.split('/').map(encode_segment).collect::<Vec<_>>().join("/")),
        None => url.to_owned(),
    }
}

fn encode_segment(s: &str) -> String {
    s.bytes()
        .map(|c| match c {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (c as char).to_string(),
            _ => format!("%{c:02X}"),
        })
        .collect()
}

pub fn open_in_browser(url: &str) {
    let url = browser_url(url);
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(windows)]
    let r = std::process::Command::new("cmd").args(["/C", "start", "", &url]).spawn();
    #[cfg(not(any(target_os = "macos", windows)))]
    let r = std::process::Command::new("xdg-open").arg(&url).spawn();
    let _ = r;
}

/// What a pane's web view asks of the window.
pub enum Event {
    /// A click inside the page: make its pane the focused one.
    Focus(String),
    /// The page's title changed (pane, title).
    Title(String, String),
    /// A still of the page arrived (pane): draw it while the page is covered.
    Still(String),
}

/// One pane's web view, made when the pane is first painted.
pub struct WebPane {
    pub url: String,
    pub id: String,
    origin: Origin,
    /// For a localhost URL on another machine: the local port that leads to its port.
    tunnel: Option<crate::tunnel::Tunnel>,
    /// The page's own title, once it has one.
    pub title: String,
    events: async_channel::Sender<Event>,
    #[cfg(any(target_os = "macos", windows))]
    view: Option<wry::WebView>,
    error: Option<String>,
    bounds: Option<Bounds<Pixels>>,
    visible: bool,
    /// The pane is herdr's focused one: the view holds the keyboard.
    focused: bool,
    /// Rendered this frame (cleared before each render).
    pub shown: bool,
    /// While something of the app's covers the window (a hover card): a picture of the page,
    /// drawn in its place, since the live page would draw over the card.
    still: std::rc::Rc<RefCell<Option<std::sync::Arc<Image>>>>,
    /// A still was asked for and hasn't come yet.
    still_asked: bool,
    /// Bumped on uncover: a still asked for under an older cover is dropped when it comes.
    still_gen: std::rc::Rc<std::cell::Cell<u64>>,
}

impl WebPane {
    pub fn new(id: String, url: String, origin: Origin, events: async_channel::Sender<Event>) -> Self {
        Self {
            url,
            id,
            origin,
            tunnel: None,
            title: String::new(),
            events,
            #[cfg(any(target_os = "macos", windows))]
            view: None,
            error: None,
            bounds: None,
            visible: false,
            focused: false,
            shown: false,
            still: Default::default(),
            still_asked: false,
            still_gen: Default::default(),
        }
    }

    /// Covered: asks for a still of the page once; the live page stays up until it comes.
    /// Uncovered: drops it. Returns the still to draw, if there is one.
    fn cover(&mut self, on: bool) -> Option<std::sync::Arc<Image>> {
        if !on {
            if self.still_asked {
                self.still_gen.set(self.still_gen.get() + 1);
            }
            self.still_asked = false;
            self.still.borrow_mut().take();
            return None;
        }
        if let Some(still) = self.still.borrow().clone() {
            return Some(still);
        }
        if !self.still_asked && self.visible {
            self.still_asked = true;
            #[cfg(target_os = "macos")]
            if let Some(v) = &self.view {
                take_still(v, self.still.clone(), self.still_gen.clone(), self.id.clone(), self.events.clone());
            }
        }
        None
    }

    /// The URL the web view loads: another machine's localhost through a tunnel
    /// (opened on first use), files through the `herdrfile` scheme.
    fn view_url(&mut self) -> Result<String, String> {
        if let Some(machine) = self.origin.machine.clone()
            && let Some((scheme, host, port, rest)) = crate::tunnel::loopback(&self.url)
        {
            if self.tunnel.is_none() {
                let named = crate::tunnel::named_host(&self.url);
                let http = scheme == "http" || scheme == "ws";
                let t = crate::tunnel::Tunnel::open(self.origin.core.clone(), machine.clone(), host.to_owned(), named, port, http)
                    .map_err(|e| format!("Cannot reach {machine}'s port {port}: {e}"))?;
                self.tunnel = Some(t);
            }
            let local = self.tunnel.as_ref().unwrap().local;
            let _ = rest;
            // the same URL when the tunnel got the same port; else only the port differs
            return Ok(if local == port { self.url.clone() } else { crate::tunnel::with_port(&self.url, local) });
        }
        Ok(view_url_on(&self.url, self.origin.machine.is_some()))
    }

    /// The URL a real browser here can open, if there is one: another machine's
    /// files can't be opened here.
    pub fn browser_url(&mut self) -> Option<String> {
        if self.origin.machine.is_none() {
            return Some(browser_url(&self.url));
        }
        if crate::tunnel::loopback(&self.url).is_some() {
            return self.view_url().ok();
        }
        path_on(&self.url, true).is_none().then(|| self.url.clone())
    }

    pub fn supported() -> bool {
        cfg!(any(target_os = "macos", windows))
    }

    /// Hides the view (pane off screen or under an overlay).
    /// Where the page was last placed, in window coordinates.
    pub fn bounds(&self) -> Option<Bounds<Pixels>> {
        self.bounds
    }

    #[cfg(test)]
    pub fn set_bounds(&mut self, bounds: Bounds<Pixels>) {
        self.bounds = Some(bounds);
    }

    pub fn hide(&mut self) {
        if self.visible {
            #[cfg(any(target_os = "macos", windows))]
            if let Some(v) = &self.view {
                if self.focused {
                    let _ = v.focus_parent();
                }
                let _ = v.set_visible(false);
            }
            self.visible = false;
            self.focused = false;
        }
    }

    /// Takes the keyboard back from the page, if it has it: a click on herdr's own UI
    /// (never inside a page, which gets its own clicks) moves the keyboard out of it.
    pub fn release_keyboard(&mut self) {
        #[cfg(any(target_os = "macos", windows))]
        if let Some(v) = &self.view
            && holds_keyboard(v, self.focused)
        {
            let _ = v.focus_parent();
        }
        self.focused = false;
    }

    pub fn reload(&self) {
        #[cfg(any(target_os = "macos", windows))]
        if let Some(v) = &self.view {
            let _ = v.evaluate_script("location.reload()");
        }
    }

    /// Places the view over `bounds` and shows it, making it on first call.
    #[allow(unused_variables)]
    fn place(&mut self, bounds: Bounds<Pixels>, focused: bool, window: &Window) {
        #[cfg(any(target_os = "macos", windows))]
        {
            if self.view.is_none() && self.error.is_none() {
                let made = self.view_url().and_then(|url| build(&self.id, &url, &self.origin, bounds, self.events.clone(), window).map_err(|e| e.to_string()));
                match made {
                    Ok(v) => {
                        self.view = Some(v);
                        self.bounds = Some(bounds);
                        self.visible = true;
                    }
                    Err(e) => self.error = Some(e),
                }
            }
            let Some(v) = &self.view else { return };
            if self.bounds != Some(bounds) {
                let _ = v.set_bounds(rect(bounds));
                self.bounds = Some(bounds);
            }
            if !self.visible {
                let _ = v.set_visible(true);
                self.visible = true;
            }
            // Ask the view, not what was last set: a click in the page takes the keyboard
            // without herdr's say (in a frame, or before herdr hears of it).
            let holds = holds_keyboard(v, self.focused);
            if focused != holds {
                let _ = if focused { v.focus() } else { v.focus_parent() };
            }
            self.focused = focused;
        }
    }
}

/// Whether the page holds the keyboard now. On macOS the window's first responder says
/// (the page takes it on any click inside it); elsewhere, what herdr last set (`set`).
#[cfg(target_os = "macos")]
fn holds_keyboard(view: &wry::WebView, _set: bool) -> bool {
    use objc2::{class, msg_send, runtime::{AnyObject, Bool}};
    use wry::WebViewExtMacOS;
    let wk = view.webview();
    // SAFETY: plain AppKit queries on live objects, on the main thread (paint and input run there).
    unsafe {
        let window: *mut AnyObject = msg_send![&*wk, window];
        if window.is_null() {
            return false;
        }
        let responder: *mut AnyObject = msg_send![window, firstResponder];
        if responder.is_null() {
            return false;
        }
        let is_view: Bool = msg_send![responder, isKindOfClass: class!(NSView)];
        if !is_view.as_bool() {
            return false;
        }
        let inside: Bool = msg_send![responder, isDescendantOf: &*wk];
        inside.as_bool()
    }
}

#[cfg(windows)]
fn holds_keyboard(_view: &wry::WebView, set: bool) -> bool {
    set
}

/// Asks WebKit for a picture of the page as it shows now; it lands in `slot` (as TIFF, which
/// GPUI decodes) and the window hears of it through `Event::Still`.
#[cfg(target_os = "macos")]
fn take_still(view: &wry::WebView, slot: std::rc::Rc<RefCell<Option<std::sync::Arc<Image>>>>, generation: std::rc::Rc<std::cell::Cell<u64>>, id: String, events: async_channel::Sender<Event>) {
    use objc2::{msg_send, runtime::AnyObject};
    use wry::WebViewExtMacOS;
    let wk = view.webview();
    let asked = generation.get();
    let done = block2::RcBlock::new(move |image: *mut AnyObject, _error: *mut AnyObject| {
        // Uncovered since it was asked for: a still kept now would show an old page next cover.
        if image.is_null() || generation.get() != asked {
            return;
        }
        // SAFETY: `image` is the NSImage WebKit hands the completion handler, alive for the call.
        let bytes = unsafe {
            let tiff: *mut AnyObject = msg_send![image, TIFFRepresentation];
            if tiff.is_null() {
                return;
            }
            let len: usize = msg_send![tiff, length];
            let ptr: *const u8 = msg_send![tiff, bytes];
            if ptr.is_null() || len == 0 {
                return;
            }
            std::slice::from_raw_parts(ptr, len).to_vec()
        };
        *slot.borrow_mut() = Some(std::sync::Arc::new(Image::from_bytes(ImageFormat::Tiff, bytes)));
        let _ = events.try_send(Event::Still(id.clone()));
    });
    // SAFETY: a nil configuration snapshots the visible page; WebKit calls `done` on the main thread.
    unsafe {
        let _: () = msg_send![&*wk, takeSnapshotWithConfiguration: std::ptr::null::<AnyObject>(), completionHandler: &*done];
    }
}

#[cfg(any(target_os = "macos", windows))]
fn rect(b: Bounds<Pixels>) -> wry::Rect {
    use wry::dpi::{LogicalPosition, LogicalSize};
    wry::Rect {
        position: LogicalPosition::new(f32::from(b.origin.x) as f64, f32::from(b.origin.y) as f64).into(),
        size: LogicalSize::new(f32::from(b.size.width).max(1.0) as f64, f32::from(b.size.height).max(1.0) as f64).into(),
    }
}

const SCHEME: &str = "herdrfile";

/// The url the web view loads: files through the `herdrfile` scheme.
#[cfg(test)]
fn view_url(url: &str) -> String {
    view_url_on(url, false)
}

/// The url the web view loads for a page on this machine or (`remote`) another:
/// files through the `herdrfile` scheme, `~/x` there as `/~/x`.
fn view_url_on(url: &str, remote: bool) -> String {
    let Some(path) = path_on(url, remote) else { return url.to_owned() };
    let path = if path.starts_with('~') { format!("/{path}") } else { path };
    let (path, rest) = match path.find(['?', '#']) {
        Some(i) => (path[..i].to_owned(), path[i..].to_owned()),
        None => (path, String::new()),
    };
    let encoded = path.split('/').map(encode_segment).collect::<Vec<_>>().join("/");
    // WebView2 has no custom schemes of its own: wry maps them to http://<scheme>.localhost
    if cfg!(windows) { format!("http://{SCHEME}.localhost{encoded}{rest}") } else { format!("{SCHEME}://localhost{encoded}{rest}") }
}

fn mime_of(path: &str) -> &'static str {
    match path.rsplit('.').next().map(str::to_ascii_lowercase).as_deref() {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("md" | "markdown" | "txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(any(target_os = "macos", windows))]
fn build(id: &str, url: &str, origin: &Origin, bounds: Bounds<Pixels>, events: async_channel::Sender<Event>, window: &Window) -> wry::Result<wry::WebView> {
    use std::borrow::Cow;
    let focus_id = id.to_owned();
    let title_id = id.to_owned();
    let title_events = events.clone();
    let builder = wry::WebViewBuilder::new()
        .with_url(url)
        .with_bounds(rect(bounds))
        .with_accept_first_mouse(true)
        .with_devtools(true)
        // a click in the page tells herdr its pane is the focused one, in its frames too
        // (where only WebKit's handler is defined, not `window.ipc`)
        .with_initialization_script_for_main_only(
            "addEventListener('mousedown',()=>{const i=window.ipc||window.webkit?.messageHandlers?.ipc||window.chrome?.webview;i?.postMessage('focus')},true)",
            false,
        )
        // a mouse wheel scrolls smoothly (see `crate::smooth_wheel`)
        .with_initialization_script(SMOOTH_WHEEL)
        .with_ipc_handler(move |req| {
            if req.body() == "focus" {
                let _ = events.try_send(Event::Focus(focus_id.clone()));
            }
        })
        .with_document_title_changed_handler(move |title| {
            let _ = title_events.try_send(Event::Title(title_id.clone(), title));
        })
        // links that open a new window go to the real browser
        .with_new_window_req_handler(|url, _| {
            open_in_browser(&url);
            wry::NewWindowResponse::Deny
        })
        .with_navigation_handler(|url| {
            // the page's own file:// links (raw files) can't load in the scheme: hand them out
            if url.starts_with("file://") {
                open_in_browser(&url);
                return false;
            }
            true
        })
        .with_asynchronous_custom_protocol(SCHEME.into(), {
            let origin = origin.clone();
            move |_, req, responder| {
                let path = percent_decode(req.uri().path());
                let origin = origin.clone();
                // Another machine's file comes over the network: off the main thread.
                let _ = std::thread::Builder::new().name("herdrfile".into()).spawn(move || {
                    responder.respond(http_response(&path, &origin).map(Cow::<'static, [u8]>::Owned));
                });
            }
        });
    // Windows: WebView2's creation waits in a modal message pump, and this runs mid-paint with
    // the app borrowed. A GPUI task woken in that pump would borrow it again and panic ("RefCell
    // already borrowed", at start when a restored tab shows a web pane): hold tasks until it's made.
    #[cfg(windows)]
    return gpui_windows::hold_foreground_tasks(|| builder.build_as_child(window));
    #[cfg(target_os = "macos")]
    crate::smooth_wheel::install();
    #[cfg(not(windows))]
    builder.build_as_child(window)
}

#[cfg(target_os = "macos")]
const SMOOTH_WHEEL: &str = crate::smooth_wheel::SCRIPT;
#[cfg(not(target_os = "macos"))]
const SMOOTH_WHEEL: &str = "";

#[cfg(any(target_os = "macos", windows))]
fn http_response(path: &str, origin: &Origin) -> wry::http::Response<Vec<u8>> {
    let body = match &origin.machine {
        Some(machine) => read_there(&origin.core, machine, path),
        None => {
            #[cfg(windows)]
            let path = path.trim_start_matches('/').replace('/', "\\");
            std::fs::read(&path).map_err(|e| e.to_string())
        }
    };
    match body {
        Ok(body) => wry::http::Response::builder()
            .header("Content-Type", mime_of(&path))
            .header("Cache-Control", "no-store")
            .header("Access-Control-Allow-Origin", "*")
            .body(body)
            .unwrap(),
        Err(_) => wry::http::Response::builder().status(404).body(Vec::new()).unwrap(),
    }
}

/// A file on another machine, read by its core: `/~/x` is `x` in its home.
#[cfg(any(target_os = "macos", windows))]
fn read_there(core: &crate::hc::Core, machine: &str, path: &str) -> Result<Vec<u8>, String> {
    use base64::Engine as _;
    let path = path.strip_prefix("/~/").or_else(|| (path == "/~").then_some(".")).unwrap_or(path);
    let r = core
        .call_timeout("machine.exec", serde_json::json!({ "argv": ["cat", "--", path], "on": machine }), std::time::Duration::from_secs(30))
        .map_err(|e| e.to_string())?;
    if r["code"] != 0 {
        return Err(format!("cat {path} on {machine}: exit {}", r["code"]));
    }
    base64::engine::general_purpose::STANDARD.decode(r["stdout"].as_str().unwrap_or_default()).map_err(|e| e.to_string())
}

/// The pane: a box whose bounds the web view follows, or, where there is no
/// web view, the url and a button to open it in the browser.
pub fn element(pane: Rc<RefCell<WebPane>>, focused: bool, blocked: bool, covered: bool, fg: Hsla, dim: Hsla) -> AnyElement {
    pane.borrow_mut().shown = !blocked;
    // Covered by a card of the app's: its still, where there is one (else the live page, until
    // the still comes; without stills, as on Windows, the page hides).
    let still = pane.borrow_mut().cover(covered);
    if let Some(still) = still.filter(|_| !blocked) {
        pane.borrow_mut().hide();
        return img(ImageSource::Image(still)).size_full().object_fit(ObjectFit::Fill).into_any_element();
    }
    let blocked = blocked || (covered && !cfg!(target_os = "macos"));
    if !WebPane::supported() || pane.borrow().error.is_some() {
        let url = pane.borrow_mut().browser_url();
        let p = pane.borrow();
        let why = p.error.clone().unwrap_or_else(|| "Web panes need macOS or Windows.".into());
        return div()
            .size_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap_2()
            .text_color(dim)
            .child(why)
            .children(url.map(|url| {
                div()
                    .id("open-in-browser")
                    .cursor_pointer()
                    .text_color(fg)
                    .child(format!("Open {url} in the browser"))
                    .on_click(move |_, _, _| open_in_browser(&url))
            }))
            .into_any_element();
    }
    let p = pane.clone();
    canvas(
        move |bounds, window, _| {
            let mut w = p.borrow_mut();
            if blocked {
                w.hide();
            } else {
                w.place(bounds, focused, window);
            }
        },
        |_, _, _, _| {},
    )
    .size_full()
    .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::{browser_url, local_path, mime_of, view_url, view_url_on};

    #[test]
    fn urls() {
        assert_eq!(local_path("file:///Users/a/b%20c.html"), Some("/Users/a/b c.html".into()));
        assert_eq!(local_path("/tmp/x.md"), Some("/tmp/x.md".into()));
        assert_eq!(local_path("https://x.dev"), None);
        assert_eq!(browser_url("/tmp/a b.html"), "file:///tmp/a%20b.html");
        assert_eq!(browser_url("https://x.dev/?a"), "https://x.dev/?a");
        if !cfg!(windows) {
            assert_eq!(view_url("file:///a/_assets/index.html?s=f-1#x"), "herdrfile://localhost/a/_assets/index.html?s=f-1#x");
        }
        assert_eq!(mime_of("/a/app.JS"), "text/javascript; charset=utf-8");
        if !cfg!(windows) {
            // another machine's home stays its own
            assert_eq!(view_url_on("~/site/index.html", true), "herdrfile://localhost/~/site/index.html");
            assert_eq!(view_url_on("/srv/a b.html", true), "herdrfile://localhost/srv/a%20b.html");
            assert_eq!(view_url_on("https://x.dev/", true), "https://x.dev/");
        }
    }
}
