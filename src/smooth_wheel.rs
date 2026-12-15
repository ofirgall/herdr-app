//! macOS: a mouse wheel scrolls web panes smoothly. A WKWebView moves a page in whole
//! jumps per wheel notch (a trackpad is smooth already), so the app catches wheel
//! events that have no precise deltas (a notched wheel, never a trackpad) over a
//! web view, before WebKit sees them, and the page eases to where the notch would
//! have taken it, animated as Chrome does (`SCRIPT`). Everything else goes to WebKit as it came.

use objc2::{class, msg_send, runtime::{AnyObject, Bool}};
use objc2_foundation::{NSPoint, NSRect, NSString};

/// Injected into every web pane: `__herdrWheel(x, y, dy)` scrolls what is under the point
/// (its nearest scrollable box, else the page) by `dy` px the way Chrome animates a wheel
/// notch (cc's ScrollOffsetAnimationCurve): ease-in-out over 200 ms for up to 120 px, down
/// to 100 ms from 480 px; a notch mid-flight moves the target and eases out from the speed
/// it has, without a restart; anything else scrolling the box ends the animation.
pub const SCRIPT: &str = r#"(()=>{
const bez=(x1,y1,x2,y2)=>{
  const cx=3*x1,bx=3*(x2-x1)-cx,ax=1-cx-bx,cy=3*y1,by=3*(y2-y1)-cy,ay=1-cy-by;
  const X=t=>((ax*t+bx)*t+cx)*t,Y=t=>((ay*t+by)*t+cy)*t,dX=t=>(3*ax*t+2*bx)*t+cx,dY=t=>(3*ay*t+2*by)*t+cy;
  const solve=x=>{
    let t=x;
    for(let i=0;i<8;i++){const e=X(t)-x;if(Math.abs(e)<1e-6)return t;const d=dX(t);if(Math.abs(d)<1e-6)break;t-=e/d;}
    let lo=0,hi=1;t=x;
    while(hi-lo>1e-6){const v=X(t);if(Math.abs(v-x)<1e-6)break;if(x>v)lo=t;else hi=t;t=(lo+hi)/2;}
    return t;
  };
  return {at:x=>x<=0?0:x>=1?1:Y(solve(x)),slope:x=>{const t=solve(Math.min(Math.max(x,0),1)),d=dX(t);return d?dY(t)/d:0;}};
};
const EASE_IN_OUT=bez(0.42,0,0.58,1);
let a=null;
const pos=(a,now)=>a.from+(a.to-a.from)*a.curve.at((now-a.start)/a.dur);
const speed=(a,now)=>(a.to-a.from)/a.dur*a.curve.slope((now-a.start)/a.dur);
const scroller=(x,y)=>{
  for(let e=document.elementFromPoint(x,y);e&&e!==document.body&&e!==document.documentElement;e=e.parentElement){
    const o=getComputedStyle(e).overflowY;
    if((o==='auto'||o==='scroll'||o==='overlay')&&e.scrollHeight>e.clientHeight+1)return e;
  }
  return document.scrollingElement||document.documentElement;
};
const frame=now=>{
  if(!a)return;
  const el=a.el;
  if(a.set!==null&&Math.abs(el.scrollTop-a.set)>2){a=null;return;}
  const done=now-a.start>=a.dur;
  el.scrollTop=done?a.to:Math.max(0,Math.min(el.scrollHeight-el.clientHeight,pos(a,now)));
  a.set=el.scrollTop;
  if(done){a=null;return;}
  requestAnimationFrame(frame);
};
window.__herdrWheel=(x,y,dy)=>{
  const now=performance.now(),el=scroller(x,y),max=el.scrollHeight-el.clientHeight;
  const running=a&&a.el===el&&now-a.start<a.dur;
  const from=running?pos(a,now):el.scrollTop,v=running?speed(a,now):0;
  const to=Math.max(0,Math.min(max,(running?a.to:el.scrollTop)+dy)),delta=to-from;
  if(Math.abs(delta)<0.5){if(!running)a=null;return;}
  const frames=Math.min(12,Math.max(6,12-(Math.abs(delta)-120)*6/360)),dur=frames*1000/60;
  let curve=EASE_IN_OUT;
  // the speed it has, as a share of the new curve's; at most what keeps the curve inside
  // [from, to] (y1 <= 1), so nearing the end of the box it slows into it without a bounce
  if(v){const n=Math.max(0,Math.min(1/0.42,v*dur/delta));curve=bez(0.42,0.42*n,0.58,1);}
  const first=!a;
  a={el,from,to,start:now,dur,curve,set:running?el.scrollTop:null};
  if(first)requestAnimationFrame(frame);
};
})()"#;

/// Px per wheel line: WebKit's own step (`Scrollbar::pixelsPerLineStep`).
const LINE: f64 = 40.0;
const NS_EVENT_MASK_SCROLL_WHEEL: u64 = 1 << 22;
/// Command, Control: the wheel zooms or the system acts; leave those alone.
const MODIFIERS: u64 = (1 << 18) | (1 << 20);

/// Starts catching wheel notches over web views, once per app run.
pub fn install() {
    thread_local!(static DONE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) });
    if DONE.with(|d| d.replace(true)) {
        return;
    }
    let handler = block2::RcBlock::new(|event: *mut AnyObject| -> *mut AnyObject {
        // SAFETY: AppKit calls this on the main thread with a live NSEvent.
        if !event.is_null() && unsafe { notch_over_web(event) } { std::ptr::null_mut() } else { event }
    });
    // SAFETY: a plain AppKit call; the monitor is retained for the life of the app.
    unsafe {
        let monitor: *mut AnyObject = msg_send![class!(NSEvent), addLocalMonitorForEventsMatchingMask: NS_EVENT_MASK_SCROLL_WHEEL, handler: &*handler];
        if !monitor.is_null() {
            let _: *mut AnyObject = msg_send![monitor, retain];
        }
    }
}

/// A wheel notch over a web view: hands it to the page and says so (the event is then dropped).
unsafe fn notch_over_web(event: *mut AnyObject) -> bool {
    unsafe {
        let precise: Bool = msg_send![event, hasPreciseScrollingDeltas];
        let flags: u64 = msg_send![event, modifierFlags];
        let dx: f64 = msg_send![event, scrollingDeltaX];
        let dy: f64 = msg_send![event, scrollingDeltaY];
        if precise.as_bool() || flags & MODIFIERS != 0 || dx != 0.0 || dy == 0.0 {
            return false;
        }
        let window: *mut AnyObject = msg_send![event, window];
        if window.is_null() {
            return false;
        }
        let content: *mut AnyObject = msg_send![window, contentView];
        if content.is_null() {
            return false;
        }
        let at: NSPoint = msg_send![event, locationInWindow];
        let in_super: NSPoint = {
            let sup: *mut AnyObject = msg_send![content, superview];
            if sup.is_null() { at } else { msg_send![sup, convertPoint: at, fromView: std::ptr::null::<AnyObject>()] }
        };
        let mut view: *mut AnyObject = msg_send![content, hitTest: in_super];
        let web = class!(WKWebView);
        while !view.is_null() {
            let is_web: Bool = msg_send![view, isKindOfClass: web];
            if is_web.as_bool() {
                break;
            }
            view = msg_send![view, superview];
        }
        if view.is_null() {
            return false;
        }
        let p: NSPoint = msg_send![view, convertPoint: at, fromView: std::ptr::null::<AnyObject>()];
        let bounds: NSRect = msg_send![view, bounds];
        let flipped: Bool = msg_send![view, isFlipped];
        let y = if flipped.as_bool() { p.y } else { bounds.size.height - p.y };
        let px = -dy * LINE;
        let js = NSString::from_str(&format!(
            "window.__herdrWheel?window.__herdrWheel({:.1},{:.1},{:.1}):scrollBy(0,{:.1})",
            p.x, y, px, px
        ));
        let _: () = msg_send![view, evaluateJavaScript: &*js, completionHandler: std::ptr::null::<AnyObject>()];
        true
    }
}
