//! The cursor warp: when the cursor jumps, a quad stretches from where it was to where it
//! is and shrinks into it, its leading corners arriving first (Neovide's trail, as Ghostty's
//! `cursor_warp` shader draws it). Pure geometry: the terminal paints the quad.

use std::time::{Duration, Instant};

/// 0: every corner moves together; 1: the leading corners jump at once.
const TRAIL_SIZE: f32 = 0.8;
/// Shorter jumps than this many cursor heights (typing, arrowing along a line) draw nothing.
const MIN_DISTANCE: f32 = 1.5;
/// How long after a jump the trail waits, so a program redrawing in passes doesn't flicker it.
const DEBOUNCE: Duration = Duration::from_millis(25);
/// The trail's width as a share of the cursor's.
const THICKNESS_X: f32 = 0.9;

/// A cursor's box, y down.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Rect {
    fn center(self) -> (f32, f32) {
        (self.x + self.w / 2.0, self.y + self.h / 2.0)
    }

    /// Top left, top right, bottom right, bottom left; narrowed to the trail's width.
    fn corners(self) -> [(f32, f32); 4] {
        let (cx, _) = self.center();
        let half = self.w / 2.0 * THICKNESS_X;
        let (l, r, t, b) = (cx - half, cx + half, self.y, self.y + self.h);
        [(l, t), (r, t), (r, b), (l, b)]
    }
}

#[derive(Clone, Copy, Debug)]
struct Jump {
    from: Rect,
    to: Rect,
    at: Instant,
}

/// One terminal's cursor: where it was last seen, and the jump being drawn.
#[derive(Debug, Default)]
pub struct CursorTrail {
    last: Option<Rect>,
    jump: Option<Jump>,
}

impl CursorTrail {
    /// Notes where the cursor is now. A far enough jump starts a trail; any other move ends
    /// the one showing. A hidden cursor (`None`) keeps its last place.
    pub fn track(&mut self, at: Option<Rect>, now: Instant) {
        let Some(at) = at else { return };
        if let Some(last) = self.last.filter(|last| *last != at) {
            let ((ax, ay), (bx, by)) = (last.center(), at.center());
            let far = (bx - ax).hypot(by - ay) > MIN_DISTANCE * at.h;
            self.jump = far.then_some(Jump { from: last, to: at, at: now });
        }
        self.last = Some(at);
    }

    /// Forgets the cursor, so the next one seen starts no trail.
    pub fn reset(&mut self) {
        *self = Self::default();
    }

    /// Whether a trail still has frames to draw.
    pub fn animating(&self, now: Instant, duration: Duration) -> bool {
        self.jump.is_some_and(|j| now < j.at + DEBOUNCE + duration)
    }

    /// The trail's corners (top left, top right, bottom right, bottom left) at `now`, or
    /// None when none shows.
    pub fn quad(&self, now: Instant, duration: Duration) -> Option<[(f32, f32); 4]> {
        let j = self.jump?;
        let t = now.checked_duration_since(j.at)?.checked_sub(DEBOUNCE)?.as_secs_f32();
        let total = duration.as_secs_f32();
        if t <= 0.0 || t >= total {
            return None;
        }
        let ((ax, ay), (bx, by)) = (j.from.center(), j.to.center());
        let s = ((bx - ax).signum_or_zero(), (by - ay).signum_or_zero());
        // How well each corner faces the move decides how fast it gets there.
        let lead = total * (1.0 - TRAIL_SIZE);
        let side = (lead + total) / 2.0;
        let pace = |dot: f32| if dot > 0.5 { lead } else if dot > -0.5 { side } else { total };
        const DIRS: [(f32, f32); 4] = [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)];
        let dots = DIRS.map(|(dx, dy)| dx * s.0 + dy * s.1);
        // A sideways move carries the whole leading edge together.
        let right = pace((dots[1] + dots[2]) / 2.0);
        let left = pace((dots[0] + dots[3]) / 2.0);
        let durations = [
            if s.0 < 0.0 { left } else { pace(dots[0]) },
            if s.0 > 0.0 { right } else { pace(dots[1]) },
            if s.0 > 0.0 { right } else { pace(dots[2]) },
            if s.0 < 0.0 { left } else { pace(dots[3]) },
        ];
        let (from, to) = (j.from.corners(), j.to.corners());
        Some(std::array::from_fn(|i| {
            let p = ease((t / durations[i]).clamp(0.0, 1.0));
            (from[i].0 + (to[i].0 - from[i].0) * p, from[i].1 + (to[i].1 - from[i].1) * p)
        }))
    }
}

/// `OSC 7776 ; shader=off|on` (BEL or ST), the Ghostty fork's per-surface shader switch.
const SHADER_OSC: &[u8] = b"\x1b]7776;shader=";
/// The longest whole request: `shader=off` ended by ST.
const SHADER_OSC_MAX: usize = SHADER_OSC.len() + "off".len() + 2;

/// Whether a terminal's program turned its effects off (`printf '\e]7776;shader=off\a'`,
/// back with `shader=on`), read from its output as it streams by. Effects are the cursor
/// trail; a pane that turned them off draws no trail while it has focus.
#[derive(Debug, Default)]
pub struct ShaderToggle {
    pub off: bool,
    /// The end of the last write, for a request split across two.
    tail: Vec<u8>,
}

impl ShaderToggle {
    pub fn watch(&mut self, bytes: &[u8]) {
        const KEEP: usize = SHADER_OSC_MAX - 1;
        // The seam: the last write's end and this one's start.
        let mut edge = std::mem::take(&mut self.tail);
        edge.extend_from_slice(&bytes[..bytes.len().min(KEEP)]);
        if let Some(off) = latest_shader_request(bytes).or_else(|| latest_shader_request(&edge)) {
            self.off = off;
        }
        let end = if bytes.len() >= KEEP { bytes } else { &edge };
        self.tail = end[end.len().saturating_sub(KEEP)..].to_vec();
    }
}

/// The last whole request in `bytes`: Some(true) to turn effects off, Some(false) on.
fn latest_shader_request(bytes: &[u8]) -> Option<bool> {
    let mut end = bytes.len();
    while let Some(at) = bytes[..end].windows(SHADER_OSC.len()).rposition(|w| w == SHADER_OSC) {
        let rest = &bytes[at + SHADER_OSC.len()..];
        for (word, off) in [(&b"off"[..], true), (&b"on"[..], false)] {
            if let Some(after) = rest.strip_prefix(word)
                && (after.starts_with(b"\x07") || after.starts_with(b"\x1b\\"))
            {
                return Some(off);
            }
        }
        end = at + SHADER_OSC.len() - 1;
    }
    None
}

/// Ease out circular: quick to leave, slow to land.
fn ease(x: f32) -> f32 {
    (1.0 - (x - 1.0).powi(2)).max(0.0).sqrt()
}

trait SignumOrZero {
    fn signum_or_zero(self) -> f32;
}

impl SignumOrZero for f32 {
    fn signum_or_zero(self) -> f32 {
        if self.abs() < f32::EPSILON { 0.0 } else { self.signum() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const D: Duration = Duration::from_millis(200);
    const CELL: Rect = Rect { x: 0.0, y: 0.0, w: 10.0, h: 20.0 };

    fn at(col: f32, row: f32) -> Rect {
        Rect { x: col * CELL.w, y: row * CELL.h, ..CELL }
    }

    fn after(start: Instant, ms: u64) -> Instant {
        start + Duration::from_millis(ms)
    }

    #[test]
    fn short_moves_and_hidden_cursors_draw_nothing() {
        let now = Instant::now();
        let mut trail = CursorTrail::default();
        trail.track(Some(at(0.0, 0.0)), now);
        trail.track(Some(at(1.0, 0.0)), now);
        assert!(trail.quad(after(now, 100), D).is_none());
        trail.track(None, now);
        trail.track(Some(at(2.0, 0.0)), now);
        assert!(trail.quad(after(now, 100), D).is_none(), "a hidden cursor keeps its place");
    }

    #[test]
    fn a_jump_waits_out_the_debounce_then_shrinks_into_the_cursor() {
        let now = Instant::now();
        let mut trail = CursorTrail::default();
        trail.track(Some(at(0.0, 0.0)), now);
        trail.track(Some(at(0.0, 5.0)), now);
        assert!(trail.quad(after(now, 10), D).is_none());
        assert!(trail.animating(after(now, 10), D));
        let q = trail.quad(after(now, 60), D).unwrap();
        // Moving down: the bottom corners lead, the top ones trail behind.
        assert!(q[2].1 > q[1].1 + 2.0 * CELL.h);
        assert!(q[0].1 < 5.0 * CELL.h - CELL.h);
        assert!(trail.quad(after(now, 25 + 200), D).is_none());
        assert!(!trail.animating(after(now, 25 + 200), D));
    }

    #[test]
    fn a_later_small_move_ends_the_trail() {
        let now = Instant::now();
        let mut trail = CursorTrail::default();
        trail.track(Some(at(0.0, 0.0)), now);
        trail.track(Some(at(0.0, 5.0)), now);
        trail.track(Some(at(1.0, 5.0)), after(now, 30));
        assert!(trail.quad(after(now, 60), D).is_none());
        trail.track(Some(at(30.0, 5.0)), after(now, 40));
        assert!(trail.quad(after(now, 100), D).is_some());
        trail.reset();
        assert!(trail.quad(after(now, 100), D).is_none());
    }

    #[test]
    fn programs_turn_effects_off_and_on_with_osc_7776() {
        let mut toggle = ShaderToggle::default();
        toggle.watch(b"hello\x1b]7776;shader=off\x07world");
        assert!(toggle.off);
        toggle.watch(b"\x1b]7776;shader=on\x1b\\");
        assert!(!toggle.off);
        toggle.watch(b"\x1b]7776;shader=off\x1b\\ then \x1b]7776;shader=on\x07");
        assert!(!toggle.off, "the last request wins");
        toggle.watch(b"\x1b]7776;shader=maybe\x07\x1b]7776;shader=of\x07\x1b]7776;shader=off");
        assert!(!toggle.off, "unknown, misspelled and unterminated requests change nothing");
        toggle.watch(b"\x07");
        assert!(toggle.off, "a request split across writes counts");
        for split in 1..SHADER_OSC_MAX {
            let mut toggle = ShaderToggle { off: true, ..Default::default() };
            let seq = b"ab\x1b]7776;shader=on\x1b\\cd";
            let (a, b) = seq.split_at(split + 1);
            toggle.watch(a);
            toggle.watch(b);
            assert!(!toggle.off, "split at {split}");
        }
    }

    #[test]
    fn a_sideways_jump_moves_its_leading_edge_as_one() {
        let now = Instant::now();
        let mut trail = CursorTrail::default();
        trail.track(Some(at(0.0, 0.0)), now);
        trail.track(Some(at(20.0, 0.0)), now);
        let q = trail.quad(after(now, 50), D).unwrap();
        assert_eq!(q[1].0, q[2].0);
        assert_eq!(q[0].0, q[3].0);
        assert!(q[1].0 > q[0].0 + 5.0 * CELL.w);
    }
}
