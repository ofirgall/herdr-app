//! Web panes: a `@web` mod block shows a page in the system's web view
//! (WKWebView on macOS, WebView2 on Windows), laid over the pane as a native
//! child view. `props.url` names the page: http(s), or a file (a path or a
//! file:// URL), which is served through the `herdrfile` scheme so the page
//! can load the files beside it. Elsewhere the pane offers to open the page in
//! the browser.
//!
//! A native view draws above everything GPUI draws, so while an overlay (picker,
//! popup, toast) or a mod's card is open the pane shows a still of its page
//! instead, and the view hides when its pane is not on screen.

use gpui::*;
use serde_json::Value;
use std::cell::RefCell;
use std::rc::Rc;

pub const MOD: &str = "@web";

/// The page a pane's props name, as given.
pub fn url_of(props: &Value) -> String {
    props.get("url").or_else(|| props.get("path")).and_then(Value::as_str).unwrap_or("about:blank").to_owned()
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
}

impl WebPane {
    pub fn new(id: String, url: String, events: async_channel::Sender<Event>) -> Self {
        Self {
            url,
            id,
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
        }
    }

    /// Covered: asks for a still of the page once; the live page stays up until it comes.
    /// Uncovered: drops it. Returns the still to draw, if there is one.
    fn cover(&mut self, on: bool) -> Option<std::sync::Arc<Image>> {
        if !on {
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
                take_still(v, self.still.clone(), self.id.clone(), self.events.clone());
            }
        }
        None
    }

    pub fn supported() -> bool {
        cfg!(any(target_os = "macos", windows))
    }

    /// Hides the view (pane off screen or under an overlay).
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
                match build(&self.id, &self.url, bounds, self.events.clone(), window) {
                    Ok(v) => {
                        self.view = Some(v);
                        self.bounds = Some(bounds);
                        self.visible = true;
                    }
                    Err(e) => self.error = Some(e.to_string()),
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
            if focused != self.focused {
                let _ = if focused { v.focus() } else { v.focus_parent() };
                self.focused = focused;
            }
        }
    }
}

/// Asks WebKit for a picture of the page as it shows now; it lands in `slot` (as TIFF, which
/// GPUI decodes) and the window hears of it through `Event::Still`.
#[cfg(target_os = "macos")]
fn take_still(view: &wry::WebView, slot: std::rc::Rc<RefCell<Option<std::sync::Arc<Image>>>>, id: String, events: async_channel::Sender<Event>) {
    use objc2::{msg_send, runtime::AnyObject};
    use wry::WebViewExtMacOS;
    let wk = view.webview();
    let done = block2::RcBlock::new(move |image: *mut AnyObject, _error: *mut AnyObject| {
        if image.is_null() {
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
fn view_url(url: &str) -> String {
    let Some(path) = local_path(url) else { return url.to_owned() };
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
fn build(id: &str, url: &str, bounds: Bounds<Pixels>, events: async_channel::Sender<Event>, window: &Window) -> wry::Result<wry::WebView> {
    use std::borrow::Cow;
    let focus_id = id.to_owned();
    let title_id = id.to_owned();
    let title_events = events.clone();
    let builder = wry::WebViewBuilder::new()
        .with_url(view_url(url))
        .with_bounds(rect(bounds))
        .with_accept_first_mouse(true)
        .with_devtools(true)
        // a click in the page tells herdr its pane is the focused one
        .with_initialization_script("addEventListener('mousedown',()=>window.ipc.postMessage('focus'),true)")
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
        .with_custom_protocol(SCHEME.into(), |_, req| {
            let path = percent_decode(req.uri().path());
            let resp = http_response(&path);
            resp.map(Cow::Owned)
        });
    // Windows: WebView2's creation waits in a modal message pump, and this runs mid-paint with
    // the app borrowed. A GPUI task woken in that pump would borrow it again and panic ("RefCell
    // already borrowed", at start when a restored tab shows a web pane): hold tasks until it's made.
    #[cfg(windows)]
    return gpui_windows::hold_foreground_tasks(|| builder.build_as_child(window));
    #[cfg(not(windows))]
    builder.build_as_child(window)
}

#[cfg(any(target_os = "macos", windows))]
fn http_response(path: &str) -> wry::http::Response<Vec<u8>> {
    #[cfg(windows)]
    let path = path.trim_start_matches('/').replace('/', "\\");
    match std::fs::read(&path) {
        Ok(body) => wry::http::Response::builder()
            .header("Content-Type", mime_of(&path))
            .header("Cache-Control", "no-store")
            .header("Access-Control-Allow-Origin", "*")
            .body(body)
            .unwrap(),
        Err(_) => wry::http::Response::builder().status(404).body(Vec::new()).unwrap(),
    }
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
        let p = pane.borrow();
        let url = p.url.clone();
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
            .child(
                div()
                    .id("open-in-browser")
                    .cursor_pointer()
                    .text_color(fg)
                    .child(format!("Open {url} in the browser"))
                    .on_click(move |_, _, _| open_in_browser(&url)),
            )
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
    use super::{browser_url, local_path, mime_of, view_url};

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
    }
}
