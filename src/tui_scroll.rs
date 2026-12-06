//! Smooth scrolling for programs that scroll their own screen (Claude Code's
//! fullscreen mode, and anything else that moves a scroll region).
//!
//! Such a program answers a wheel notch by moving part of its screen with a
//! scroll region: `CSI t;b r` (rows t to b), `CSI n S` (up) or `CSI n T`
//! (down), `CSI r`, then it draws the rows that came into view. `Watch` reads
//! those moves from the output as it streams by; the terminal then draws the
//! region where it was and slides it into place (`Slide`), with the rows that
//! left it from the last frame, instead of jumping.
use std::time::{Duration, Instant};

/// Rows `top..=bottom` (0-based) moved by `rows`: up (content toward the top,
/// `CSI S`) when positive, down when negative.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Shift {
    pub top: u16,
    pub bottom: u16,
    pub rows: i32,
}

#[derive(Default, Debug)]
enum State {
    #[default]
    Ground,
    Esc,
    Csi,
    /// OSC, DCS, APC, PM, SOS: skipped to BEL or ST.
    Text,
    TextEsc,
}

/// The scroll region moves in a program's output since the last frame.
#[derive(Default, Debug)]
pub struct Watch {
    state: State,
    /// The CSI being read: its parameter and intermediate bytes.
    csi: Vec<u8>,
    /// The scroll region, 1-based and inclusive; `None` is the whole screen
    /// (also for a bottom given as 0 or left out, via `u16::MAX`).
    region: Option<(u16, u16)>,
    pending: Option<(Option<(u16, u16)>, i32)>,
    /// Moves that can't be drawn as one slide (two regions, both ways).
    mixed: bool,
}

impl Watch {
    pub fn watch(&mut self, bytes: &[u8]) {
        let mut i = 0;
        while i < bytes.len() {
            if matches!(self.state, State::Ground) {
                // Most output is text: skip to the next escape.
                match bytes[i..].iter().position(|&b| b == 0x1b) {
                    Some(at) => i += at,
                    None => return,
                }
            }
            let b = bytes[i];
            i += 1;
            self.state = match std::mem::take(&mut self.state) {
                State::Ground => State::Esc,
                State::Esc => match b {
                    b'[' => {
                        self.csi.clear();
                        State::Csi
                    }
                    b']' | b'P' | b'_' | b'^' | b'X' => State::Text,
                    b'c' => {
                        // RIS: a reset, the region with it.
                        self.region = None;
                        self.mixed = true;
                        State::Ground
                    }
                    0x1b => State::Esc,
                    _ => State::Ground,
                },
                State::Csi => match b {
                    0x20..=0x3f => {
                        // Longer than any sequence we read: still skipped to its end.
                        if self.csi.len() < 32 {
                            self.csi.push(b);
                        } else {
                            self.csi[0] = b'!';
                        }
                        State::Csi
                    }
                    0x40..=0x7e => {
                        self.csi_end(b);
                        State::Ground
                    }
                    0x1b => State::Esc,
                    // C0 controls inside a CSI run as they come; others cancel it.
                    0x00..=0x1f => State::Csi,
                    _ => State::Ground,
                },
                State::Text => match b {
                    0x07 => State::Ground,
                    0x1b => State::TextEsc,
                    _ => State::Text,
                },
                State::TextEsc => match b {
                    b'\\' => State::Ground,
                    // A string cut short by a new escape.
                    b'[' => {
                        self.csi.clear();
                        State::Csi
                    }
                    0x1b => State::TextEsc,
                    _ => State::Text,
                },
            };
        }
    }

    fn csi_end(&mut self, end: u8) {
        let params = &self.csi;
        // Private (`?`, `>`, `<`, `=`) or with intermediates: another sequence.
        let plain = params.iter().all(|b| b.is_ascii_digit() || *b == b';');
        if !plain {
            // Switching screens leaves the region's moves behind.
            if matches!(end, b'h' | b'l') && params.starts_with(b"?") {
                let p = &params[1..];
                if p.split(|b| *b == b';').any(|m| matches!(m, b"1049" | b"1047" | b"47")) {
                    self.region = None;
                    self.mixed = true;
                }
            }
            return;
        }
        let nums: Vec<u16> = params.split(|b| *b == b';').map(|p| std::str::from_utf8(p).ok().and_then(|s| s.parse().ok()).unwrap_or(0)).collect();
        match end {
            b'r' => {
                let top = nums.first().copied().unwrap_or(0).max(1);
                let bottom = nums.get(1).copied().unwrap_or(0);
                self.region = (params.iter().any(|b| *b != b';')).then_some((top, if bottom == 0 { u16::MAX } else { bottom }));
            }
            // `CSI n T` with five parameters is mouse highlight tracking, not a scroll.
            b'S' | b'T' if nums.len() == 1 => {
                let n = i32::from(nums[0].max(1));
                self.moved(if end == b'S' { n } else { -n });
            }
            _ => {}
        }
    }

    fn moved(&mut self, rows: i32) {
        match &mut self.pending {
            None => self.pending = Some((self.region, rows)),
            Some((region, sum)) if *region == self.region && sum.signum() == rows.signum() => *sum += rows,
            Some(_) => self.mixed = true,
        }
    }

    /// The moves since the last call as one shift, on a screen of `rows` rows.
    pub fn take(&mut self, rows: u16) -> Option<Shift> {
        let pending = self.pending.take();
        if std::mem::take(&mut self.mixed) {
            return None;
        }
        let (region, moved) = pending?;
        let (top, bottom) = region.unwrap_or((1, u16::MAX));
        let (top, bottom) = (top.saturating_sub(1), bottom.min(rows).saturating_sub(1));
        // A region past the screen, or a move as tall as it: nothing stays to slide.
        (top < bottom && moved.unsigned_abs() < u32::from(bottom - top + 1)).then_some(Shift { top, bottom, rows: moved })
    }
}

/// A region drawn on its way to where the program put it.
pub struct Slide<T> {
    pub top: usize,
    pub bottom: usize,
    /// Rows still to go when it started, positive below its place.
    from: f32,
    start: Instant,
    /// Rows that left the region, nearest first: above it when content moved
    /// up, below when down.
    pub gone: Vec<T>,
}

impl<T> Slide<T> {
    /// Adds a shift to what is still sliding. `left` gives the last frame's
    /// row at a position: the rows that leave the region are kept from it.
    pub fn shifted(slide: Option<Self>, shift: Shift, now: Instant, duration: Duration, left: impl Fn(usize) -> Option<T>) -> Option<Self> {
        let (top, bottom, n) = (shift.top as usize, shift.bottom as usize, shift.rows);
        let height = bottom - top + 1;
        // Leaving rows, nearest to the region first.
        let leaving: Option<Vec<T>> = if n > 0 {
            (top..top + n as usize).rev().map(&left).collect()
        } else {
            (bottom + 1 - n.unsigned_abs() as usize..=bottom).map(&left).collect()
        };
        let leaving = leaving?;
        let (from, gone) = match slide {
            // Same region, same way: keep going from where it is.
            Some(s) if s.top == top && s.bottom == bottom && s.offset(now, duration).signum() == (n as f32).signum() => {
                let from = s.offset(now, duration) + n as f32;
                let mut gone = leaving;
                gone.extend(s.gone);
                (from, gone)
            }
            _ => (n as f32, leaving),
        };
        let mut gone = gone;
        // The farthest a row can be drawn: past it, nothing shows.
        gone.truncate(height.min(from.abs().ceil() as usize));
        Some(Slide { top, bottom, from, start: now, gone })
    }

    /// How far (in rows) the region is from its place: positive below it.
    pub fn offset(&self, now: Instant, duration: Duration) -> f32 {
        let t = (now.saturating_duration_since(self.start).as_secs_f32() / duration.as_secs_f32().max(1e-3)).min(1.0);
        self.from * (1.0 - ease(t))
    }

    pub fn done(&self, now: Instant, duration: Duration) -> bool {
        now.saturating_duration_since(self.start) >= duration
    }

    pub fn contains(&self, y: usize) -> bool {
        (self.top..=self.bottom).contains(&y)
    }

    /// Where the `i`th row that left is drawn, in rows, before the offset.
    pub fn gone_row(&self, i: usize) -> f32 {
        if self.from > 0.0 { self.top as f32 - 1.0 - i as f32 } else { self.bottom as f32 + 1.0 + i as f32 }
    }
}

/// Ease out cubic: quick to leave, slow to land.
fn ease(t: f32) -> f32 {
    1.0 - (1.0 - t).powi(3)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shift(bytes: &[&[u8]], rows: u16) -> Option<Shift> {
        let mut w = Watch::default();
        for b in bytes {
            w.watch(b);
        }
        w.take(rows)
    }

    #[test]
    fn reads_claude_codes_wheel_answer() {
        // As captured from Claude Code 2.1 fullscreen, one notch up.
        let notch = b"\x1b[?2026h\x1b[?25l\x1b[2;24r\x1b[2T\x1b[r\x1b[2;1Hrow\x1b[3;1Hrow\x1b[?2026l";
        assert_eq!(shift(&[notch], 30), Some(Shift { top: 1, bottom: 23, rows: -2 }));
        let down = b"\x1b[2;24r\x1b[2S\x1b[r";
        assert_eq!(shift(&[down], 30), Some(Shift { top: 1, bottom: 23, rows: 2 }));
    }

    #[test]
    fn a_move_split_across_writes_is_read() {
        assert_eq!(shift(&[b"\x1b[2;2", b"4r\x1b", b"[3", b"S\x1b[r"], 30), Some(Shift { top: 1, bottom: 23, rows: 3 }));
    }

    #[test]
    fn moves_one_way_add_up_and_both_ways_draw_nothing() {
        assert_eq!(shift(&[b"\x1b[2;24r\x1b[2S\x1b[r", b"\x1b[2;24r\x1b[3S\x1b[r"], 30).map(|s| s.rows), Some(5));
        assert_eq!(shift(&[b"\x1b[2;24r\x1b[2S\x1b[2T\x1b[r"], 30), None);
        assert_eq!(shift(&[b"\x1b[2;24r\x1b[2S\x1b[3;24r\x1b[2S"], 30), None);
    }

    #[test]
    fn other_sequences_are_not_moves() {
        // XTSMGRAPHICS, mouse highlight tracking, "[2S" as a title's text.
        assert_eq!(shift(&[b"\x1b[?1;1;0S", b"\x1b[1;2;3;4;5T", b"\x1b]0;[2S\x07"], 30), None);
        // The default region is the whole screen.
        assert_eq!(shift(&[b"\x1b[r\x1b[S"], 30), Some(Shift { top: 0, bottom: 29, rows: 1 }));
        // A move as tall as the region replaces it all.
        assert_eq!(shift(&[b"\x1b[2;5r\x1b[4S"], 30), None);
        // Switching screens forgets the moves.
        assert_eq!(shift(&[b"\x1b[2;24r\x1b[2S\x1b[?1049l"], 30), None);
        assert_eq!(shift(&[], 30), None);
    }

    #[test]
    fn a_slide_keeps_the_rows_that_left_and_lands_in_place() {
        let d = Duration::from_millis(100);
        let now = Instant::now();
        // Content moved up 2 in rows 1..=10: old rows 1 and 2 left above, 2 nearest.
        let s = Slide::shifted(None, Shift { top: 1, bottom: 10, rows: 2 }, now, d, Some).unwrap();
        assert_eq!(s.gone, vec![2, 1]);
        assert_eq!(s.offset(now, d), 2.0);
        assert_eq!((s.gone_row(0), s.gone_row(1)), (0.0, -1.0));
        assert!(s.offset(now + d / 2, d) < 1.0 && s.offset(now + d / 2, d) > 0.0);
        assert_eq!(s.offset(now + d, d), 0.0);
        assert!(s.done(now + d, d));
        // Down: the rows below leave, nearest first, and it starts above its place.
        let s = Slide::shifted(None, Shift { top: 1, bottom: 10, rows: -3 }, now, d, Some).unwrap();
        assert_eq!(s.gone, vec![8, 9, 10]);
        assert_eq!(s.offset(now, d), -3.0);
        assert_eq!(s.gone_row(0), 11.0);
    }

    #[test]
    fn a_second_notch_carries_on_from_where_the_first_is() {
        let d = Duration::from_millis(100);
        let now = Instant::now();
        let s = Slide::shifted(None, Shift { top: 1, bottom: 10, rows: 2 }, now, d, |y| Some(y * 10)).unwrap();
        let mid = now + d / 2;
        let left = s.offset(mid, d);
        let s = Slide::shifted(Some(s), Shift { top: 1, bottom: 10, rows: 2 }, mid, d, |y| Some(y)).unwrap();
        assert_eq!(s.offset(mid, d), left + 2.0);
        // This notch's leaving rows sit nearest; the last notch's beyond them.
        assert_eq!(&s.gone[..2], &[2, 1]);
        // Turning back starts over.
        let s = Slide::shifted(Some(s), Shift { top: 1, bottom: 10, rows: -1 }, mid, d, Some).unwrap();
        assert_eq!(s.offset(mid, d), -1.0);
        assert_eq!(s.gone, vec![10]);
    }
}
