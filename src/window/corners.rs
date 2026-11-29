use super::*;

pub(super) struct Cover {
    radii: [f32; 4],
    outside: Hsla,
    frames: RefCell<Vec<Frame>>,
}

struct Frame {
    bounds: Bounds<Pixels>,
    clip: Bounds<Pixels>,
    width: Pixels,
    color: Hsla,
}

impl Cover {
    pub(super) fn new(node: &Node) -> Option<Rc<Self>> {
        let corners = node.corners.as_ref()?;
        if matches!(node.kind, Kind::Block { .. }) || corners.radii.iter().all(|r| *r == 0.) {
            return None;
        }
        let outside = settings::parse_hex(&corners.outside).or_else(|| {
            settings::theme()
                .get(&corners.outside)
                .and_then(|value| settings::parse_hex(value))
        })?;
        (outside.a == 1.).then(|| {
            Rc::new(Self {
                radii: corners.radii,
                outside,
                frames: RefCell::default(),
            })
        })
    }

    pub(super) fn with_frame(self: &Rc<Self>, el: Div, width: Pixels, color: Hsla) -> Div {
        if width == px(0.) || color.a == 0. {
            return el;
        }
        let cover = self.clone();
        el.on_paint(move |bounds, window, _| {
            cover.frames.borrow_mut().push(Frame {
                bounds,
                clip: window.content_mask().bounds,
                width,
                color,
            });
        })
    }

    pub(super) fn wrap(self: Rc<Self>, el: Div) -> AnyElement {
        div()
            .relative()
            .size_full()
            .child(el)
            .child(
                canvas(
                    |_, _, _| (),
                    move |bounds, _, window, _| self.paint(bounds, window),
                )
                .absolute()
                .inset_0(),
            )
            .into_any_element()
    }

    fn paint(&self, bounds: Bounds<Pixels>, window: &mut Window) {
        let scale = window.scale_factor();
        let bounds = snap_bounds(bounds, scale);
        let max_radius = bounds.size.width.0.min(bounds.size.height.0) * 0.5;
        let [tl, tr, br, bl] = self
            .radii
            .map(|r| (f32::from(settings::z(r)) * scale).min(max_radius));
        let radii = Corners {
            top_left: tl,
            top_right: tr,
            bottom_right: br,
            bottom_left: bl,
        };
        let cover_outset = tl.max(tr).max(br).max(bl).ceil() + 2.;
        let mut frames = self.frames.borrow_mut();
        for (radius, right, bottom) in [
            (tl, false, false),
            (tr, true, false),
            (br, true, true),
            (bl, false, true),
        ] {
            // Only sample centers strictly inside the corner square need an arc.
            let side = ScaledPixels((radius - 0.5).ceil().max(0.));
            if side.0 == 0. {
                continue;
            }
            let x = if right {
                bounds.right() - side
            } else {
                bounds.left()
            };
            let y = if bottom {
                bounds.bottom() - side
            } else {
                bounds.top()
            };
            let tile = Bounds::new(point(x, y), size(side, side));
            let layer = mask_bounds(tile, scale);
            window.paint_layer(layer, |window| {
                for frame in frames.iter() {
                    let stroke = round_to_pixel(f32::from(frame.width).max(0.) * scale).max(1.);
                    let interior = snap_bounds(frame.bounds, scale).dilate(ScaledPixels(-stroke));
                    if interior.is_empty() {
                        continue;
                    }
                    // The straight frame already fully owns its snapped border
                    // pixels. Add only what the curve reaches inside that border.
                    let clip = tile
                        .intersect(&interior)
                        .intersect(&cover_bounds(frame.clip, scale));
                    if !clip.is_empty() {
                        paint_border(window, bounds, radii, clip, 2., stroke, frame.color);
                    }
                }
            });
            window.paint_layer(layer, |window| {
                paint_border(window, bounds, radii, tile, cover_outset, 0., self.outside);
            });
        }
        frames.clear();
    }
}

fn round_to_pixel(value: f32) -> f32 {
    (value.abs() - 0.5).ceil().copysign(value)
}

fn snap_bounds(bounds: Bounds<Pixels>, scale: f32) -> Bounds<ScaledPixels> {
    let snap = |v: Pixels| ScaledPixels(round_to_pixel(f32::from(v) * scale));
    Bounds::from_corners(bounds.origin.map(snap), bounds.bottom_right().map(snap))
}

fn cover_bounds(bounds: Bounds<Pixels>, scale: f32) -> Bounds<ScaledPixels> {
    Bounds::from_corners(
        bounds
            .origin
            .map(|v| ScaledPixels((f32::from(v) * scale).floor())),
        bounds
            .bottom_right()
            .map(|v| ScaledPixels((f32::from(v) * scale).ceil())),
    )
}

fn mask_bounds(bounds: Bounds<ScaledPixels>, scale: f32) -> Bounds<Pixels> {
    // GPUI floors the near edge and ceils the far edge of a mask.
    // A quarter-pixel inset keeps both results stable through division.
    bounds.dilate(ScaledPixels(-0.25)).map(|v| px(v.0 / scale))
}

fn paint_border(
    window: &mut Window,
    bounds: Bounds<ScaledPixels>,
    radii: Corners<f32>,
    clip: Bounds<ScaledPixels>,
    outset: f32,
    stroke: f32,
    color: Hsla,
) {
    let scale = window.scale_factor();
    let bounds = bounds.dilate(ScaledPixels(outset)).map(|v| px(v.0 / scale));
    let radii = radii.map(|r| px((r + outset) / scale));
    let mask = ContentMask {
        bounds: mask_bounds(clip, scale),
    };
    // The shader interpolates RGB even at alpha zero.
    window.with_content_mask(Some(mask), |window| {
        window.paint_quad(quad(
            bounds,
            radii,
            color.opacity(0.),
            px((stroke + outset) / scale),
            color,
            BorderStyle::default(),
        ));
    });
}
