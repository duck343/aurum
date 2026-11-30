use fontdue::layout::{CoordinateSystem, Layout, LayoutSettings, TextStyle};
use fontdue::{Font, FontSettings};
use tiny_skia::{
    Color, FillRule, FilterQuality, GradientStop, IntSize, LineCap, Paint, Path, PathBuilder, Pixmap, PixmapPaint, Point, RadialGradient, Rect, SpreadMode, Stroke, Transform,
};

pub const WIDTH: f32 = 720.0;
pub const HEIGHT: f32 = 440.0;
const DUCK_TOP: f32 = 80.0;
const DUCK_SIZE: f32 = 64.0;
const TITLE_TOP: f32 = 150.0;
const TITLE_SIZE: f32 = 60.0;
const TAGLINE_TOP: f32 = 232.0;
const ACTION_CENTER: f32 = 292.0;
const BUTTON_HEIGHT: f32 = 34.0;
const META_TOP: f32 = 322.0;
const PROGRESS_WIDTH: f32 = 260.0;

const TEXT: (f32, f32, f32) = (0.957, 0.945, 0.918);
const MUTED: (f32, f32, f32) = (0.604, 0.639, 0.698);
const GOLD: (f32, f32, f32) = (0.949, 0.710, 0.271);
const GOLD_LIGHT: (f32, f32, f32) = (1.0, 0.886, 0.639);
const GOLD_DEEP: (f32, f32, f32) = (0.725, 0.502, 0.122);
const INK: (f32, f32, f32) = (0.071, 0.051, 0.016);

pub struct Assets {
    aura: Pixmap,
    duck: Pixmap,
    bold: Font,
    semi: Font,
    regular: Font,
}

pub struct View<'a> {
    pub button: Option<&'a str>,
    pub button_hover: bool,
    pub progress: Option<f32>,
    pub meta: &'a str,
    pub meta_warn: bool,
    pub close_hover: bool,
    pub close_enabled: bool,
}

fn decode(bytes: &[u8]) -> Pixmap {
    let image = image::load_from_memory(bytes).expect("asset").to_rgba8();
    let (w, h) = image.dimensions();
    let mut data = image.into_raw();
    for px in data.chunks_exact_mut(4) {
        let a = px[3] as u32;
        for c in &mut px[..3] {
            *c = ((*c as u32 * a + 127) / 255) as u8;
        }
    }
    Pixmap::from_vec(data, IntSize::from_wh(w, h).expect("size")).expect("pixmap")
}

fn font(names: &[&str]) -> Font {
    for name in names {
        if let Ok(bytes) = std::fs::read(format!(r"C:\Windows\Fonts\{name}")) {
            if let Ok(font) = Font::from_bytes(bytes, FontSettings::default()) {
                return font;
            }
        }
    }
    panic!("no system font");
}

impl Assets {
    pub fn load() -> Self {
        Self {
            aura: decode(include_bytes!("../assets/aura.webp")),
            duck: decode(include_bytes!("../assets/duck.png")),
            bold: font(&["segoeuib.ttf", "arialbd.ttf"]),
            semi: font(&["seguisb.ttf", "segoeuib.ttf", "arialbd.ttf"]),
            regular: font(&["segoeui.ttf", "arial.ttf"]),
        }
    }

    pub fn icon(&self) -> (Vec<u8>, u32, u32) {
        let size = 64u32;
        let mut pix = Pixmap::new(size, size).expect("icon");
        let s = size as f32 / self.duck.width() as f32;
        pix.draw_pixmap(0, 0, self.duck.as_ref(), &PixmapPaint { quality: FilterQuality::Bicubic, ..Default::default() }, Transform::from_scale(s, s), None);
        let mut data = pix.take();
        for px in data.chunks_exact_mut(4) {
            let a = px[3] as u32;
            if a > 0 {
                for c in &mut px[..3] {
                    *c = ((*c as u32 * 255 + a / 2) / a).min(255) as u8;
                }
            }
        }
        (data, size, size)
    }
}

struct Mask {
    data: Vec<f32>,
    w: usize,
    h: usize,
}

impl Mask {
    fn new(w: usize, h: usize) -> Self {
        Self { data: vec![0.0; w * h], w, h }
    }

    fn padded(&self, pad: usize) -> Mask {
        let mut out = Mask::new(self.w + pad * 2, self.h + pad * 2);
        for y in 0..self.h {
            let src = &self.data[y * self.w..(y + 1) * self.w];
            let start = (y + pad) * out.w + pad;
            out.data[start..start + self.w].copy_from_slice(src);
        }
        out
    }

    fn blur(&mut self, radius: usize) {
        if radius == 0 {
            return;
        }
        let mut tmp = vec![0.0f32; self.data.len()];
        let norm = 1.0 / (radius * 2 + 1) as f32;
        for _ in 0..3 {
            for y in 0..self.h {
                let row = &self.data[y * self.w..(y + 1) * self.w];
                let mut sum = 0.0;
                for x in 0..=radius.min(self.w - 1) {
                    sum += row[x];
                }
                for x in 0..self.w {
                    tmp[y * self.w + x] = sum * norm;
                    if x + radius + 1 < self.w {
                        sum += row[x + radius + 1];
                    }
                    if x >= radius {
                        sum -= row[x - radius];
                    }
                }
            }
            for x in 0..self.w {
                let mut sum = 0.0;
                for y in 0..=radius.min(self.h - 1) {
                    sum += tmp[y * self.w + x];
                }
                for y in 0..self.h {
                    self.data[y * self.w + x] = sum * norm;
                    if y + radius + 1 < self.h {
                        sum += tmp[(y + radius + 1) * self.w + x];
                    }
                    if y >= radius {
                        sum -= tmp[(y - radius) * self.w + x];
                    }
                }
            }
        }
    }
}

fn text_mask(font: &Font, px: f32, text: &str) -> Mask {
    let mut layout = Layout::new(CoordinateSystem::PositiveYDown);
    layout.reset(&LayoutSettings::default());
    layout.append(&[font], &TextStyle::new(text, px, 0));
    let glyphs = layout.glyphs();
    let mut width = 0.0f32;
    for glyph in glyphs {
        let advance = font.metrics_indexed(glyph.key.glyph_index, px).advance_width;
        width = width.max(glyph.x + glyph.width as f32).max(glyph.x + advance);
    }
    let height = layout.height().ceil().max(1.0) as usize;
    let mut mask = Mask::new(width.ceil().max(1.0) as usize + 2, height + 2);
    for glyph in glyphs {
        if glyph.width == 0 {
            continue;
        }
        let (metrics, bitmap) = font.rasterize_config(glyph.key);
        let gx = glyph.x.round() as i32 + 1;
        let gy = glyph.y.round() as i32 + 1;
        for row in 0..metrics.height {
            for col in 0..metrics.width {
                let x = gx + col as i32;
                let y = gy + row as i32;
                if x < 0 || y < 0 || x as usize >= mask.w || y as usize >= mask.h {
                    continue;
                }
                let value = bitmap[row * metrics.width + col] as f32 / 255.0;
                let slot = &mut mask.data[y as usize * mask.w + x as usize];
                *slot = slot.max(value);
            }
        }
    }
    mask
}

fn composite(pix: &mut Pixmap, mask: &Mask, x0: i32, y0: i32, alpha: f32, color: impl Fn(f32) -> (f32, f32, f32)) {
    let (pw, ph) = (pix.width() as i32, pix.height() as i32);
    let data = pix.data_mut();
    for y in 0..mask.h {
        let py = y0 + y as i32;
        if py < 0 || py >= ph {
            continue;
        }
        let (r, g, b) = color(y as f32 / mask.h.max(1) as f32);
        for x in 0..mask.w {
            let px = x0 + x as i32;
            if px < 0 || px >= pw {
                continue;
            }
            let a = (mask.data[y * mask.w + x] * alpha).clamp(0.0, 1.0);
            if a <= 0.0 {
                continue;
            }
            let i = (py * pw + px) as usize * 4;
            let ia = 1.0 - a;
            data[i] = (r * 255.0 * a + data[i] as f32 * ia).round() as u8;
            data[i + 1] = (g * 255.0 * a + data[i + 1] as f32 * ia).round() as u8;
            data[i + 2] = (b * 255.0 * a + data[i + 2] as f32 * ia).round() as u8;
            data[i + 3] = 255;
        }
    }
}

fn glow(pix: &mut Pixmap, mask: &Mask, x0: i32, y0: i32, radius: usize, alpha: f32, tint: (f32, f32, f32)) {
    let pad = radius * 3;
    let mut wide = mask.padded(pad);
    wide.blur(radius);
    composite(pix, &wide, x0 - pad as i32, y0 - pad as i32, alpha, |_| tint);
}

fn lerp(a: (f32, f32, f32), b: (f32, f32, f32), t: f32) -> (f32, f32, f32) {
    (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t, a.2 + (b.2 - a.2) * t)
}

fn gold_ramp(t: f32) -> (f32, f32, f32) {
    if t < 0.52 {
        lerp(GOLD_LIGHT, GOLD, t / 0.52)
    } else {
        lerp(GOLD, GOLD_DEEP, (t - 0.52) / 0.48)
    }
}

fn centered_text(pix: &mut Pixmap, font: &Font, px: f32, text: &str, cx: f32, top: f32, alpha: f32, color: impl Fn(f32) -> (f32, f32, f32)) -> Mask {
    let mask = text_mask(font, px, text);
    let x0 = (cx - mask.w as f32 / 2.0).round() as i32;
    composite(pix, &mask, x0, top.round() as i32, alpha, color);
    mask
}

fn rounded(x: f32, y: f32, w: f32, h: f32, r: f32) -> Option<Path> {
    let r = r.min(w / 2.0).min(h / 2.0);
    let k = 0.5523 * r;
    let mut pb = PathBuilder::new();
    pb.move_to(x + r, y);
    pb.line_to(x + w - r, y);
    pb.cubic_to(x + w - r + k, y, x + w, y + r - k, x + w, y + r);
    pb.line_to(x + w, y + h - r);
    pb.cubic_to(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h);
    pb.line_to(x + r, y + h);
    pb.cubic_to(x + r - k, y + h, x, y + h - r + k, x, y + h - r);
    pb.line_to(x, y + r);
    pb.cubic_to(x, y + r - k, x + r - k, y, x + r, y);
    pb.close();
    pb.finish()
}

fn color(c: (f32, f32, f32), a: f32) -> Color {
    Color::from_rgba(c.0, c.1, c.2, a.clamp(0.0, 1.0)).unwrap_or(Color::BLACK)
}

fn fill(pix: &mut Pixmap, path: &Path, paint: &Paint) {
    pix.fill_path(path, paint, FillRule::Winding, Transform::identity(), None);
}

fn solid(c: (f32, f32, f32), a: f32) -> Paint<'static> {
    let mut paint = Paint::default();
    paint.set_color(color(c, a));
    paint.anti_alias = true;
    paint
}

pub fn base(assets: &Assets, scale: f32, tagline: &str) -> Pixmap {
    let w = (WIDTH * scale).round() as u32;
    let h = (HEIGHT * scale).round() as u32;
    let mut pix = Pixmap::new(w, h).expect("canvas");
    pix.fill(Color::from_rgba8(12, 16, 24, 255));
    let (iw, ih) = (assets.aura.width() as f32, assets.aura.height() as f32);
    let s = (w as f32 / iw).max(h as f32 / ih) * 1.04;
    let tx = (w as f32 - iw * s) / 2.0;
    let ty = h as f32 - ih * s + 18.0 * scale;
    pix.draw_pixmap(0, 0, assets.aura.as_ref(), &PixmapPaint { quality: FilterQuality::Bicubic, ..Default::default() }, Transform::from_row(s, 0.0, 0.0, s, tx, ty), None);
    let cx = w as f32 / 2.0;
    if let Some(shader) = RadialGradient::new(
        Point::from_xy(cx, 170.0 * scale),
        Point::from_xy(cx, 170.0 * scale),
        300.0 * scale,
        vec![GradientStop::new(0.0, color(GOLD, 0.17)), GradientStop::new(1.0, color(GOLD, 0.0))],
        SpreadMode::Pad,
        Transform::identity(),
    ) {
        let paint = Paint { shader, anti_alias: true, ..Default::default() };
        if let Some(rect) = Rect::from_xywh(0.0, 0.0, w as f32, h as f32) {
            pix.fill_rect(rect, &paint, Transform::identity(), None);
        }
    }
    let duck_px = (DUCK_SIZE * scale).round() as u32;
    let mut duck = Pixmap::new(duck_px, duck_px).expect("duck");
    let ds = duck_px as f32 / assets.duck.width() as f32;
    duck.draw_pixmap(0, 0, assets.duck.as_ref(), &PixmapPaint { quality: FilterQuality::Bicubic, ..Default::default() }, Transform::from_scale(ds, ds), None);
    let mut duck_mask = Mask::new(duck_px as usize, duck_px as usize);
    for (i, px) in duck.data().chunks_exact(4).enumerate() {
        duck_mask.data[i] = px[3] as f32 / 255.0;
    }
    let dx = (cx - duck_px as f32 / 2.0).round() as i32;
    let dy = (DUCK_TOP * scale).round() as i32;
    glow(&mut pix, &duck_mask, dx, dy, (36.0 * scale) as usize, 0.32, GOLD);
    glow(&mut pix, &duck_mask, dx, dy, (12.0 * scale) as usize, 0.5, GOLD);
    pix.draw_pixmap(dx, dy, duck.as_ref(), &PixmapPaint::default(), Transform::identity(), None);
    let title = text_mask(&assets.bold, TITLE_SIZE * scale, "Aurum");
    let tx0 = (cx - title.w as f32 / 2.0).round() as i32;
    let ty0 = (TITLE_TOP * scale).round() as i32;
    glow(&mut pix, &title, tx0, ty0, (20.0 * scale) as usize, 0.34, GOLD);
    let top = title.data.chunks(title.w).position(|row| row.iter().any(|v| *v > 0.05)).unwrap_or(0) as f32;
    let bottom = title.data.chunks(title.w).rposition(|row| row.iter().any(|v| *v > 0.05)).unwrap_or(title.h) as f32;
    let span = (bottom - top).max(1.0);
    let mh = title.h as f32;
    composite(&mut pix, &title, tx0, ty0, 1.0, |t| gold_ramp(((t * mh) - top).max(0.0) / span));
    centered_text(&mut pix, &assets.regular, 14.5 * scale, tagline, cx, TAGLINE_TOP * scale, 1.0, |_| MUTED);
    dither(&mut pix);
    pix
}

fn dither(pix: &mut Pixmap) {
    let mut seed = 0x9e3779b9u32;
    for px in pix.data_mut().chunks_exact_mut(4) {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        let n = (seed % 3) as i16 - 1;
        for c in &mut px[..3] {
            *c = (*c as i16 + n).clamp(0, 255) as u8;
        }
    }
}

pub fn button_rect(assets: &Assets, label: &str) -> (f32, f32, f32, f32) {
    let mask = text_mask(&assets.semi, 13.5, label);
    let w = mask.w as f32 + 40.0;
    (WIDTH / 2.0 - w / 2.0, ACTION_CENTER - BUTTON_HEIGHT / 2.0, w, BUTTON_HEIGHT)
}

pub fn close_rect() -> (f32, f32, f32, f32) {
    (WIDTH - 46.0, 10.0, 34.0, 34.0)
}

pub fn frame(base: &Pixmap, assets: &Assets, scale: f32, view: &View) -> Pixmap {
    let mut pix = base.clone();
    let cx = pix.width() as f32 / 2.0;
    if view.close_enabled {
        let (x, y, w, h) = close_rect();
        let (x, y, w, h) = (x * scale, y * scale, w * scale, h * scale);
        if view.close_hover {
            if let Some(path) = rounded(x, y, w, h, 8.0 * scale) {
                fill(&mut pix, &path, &solid((1.0, 1.0, 1.0), 0.08));
            }
        }
        let (mx, my, d) = (x + w / 2.0, y + h / 2.0, 5.0 * scale);
        let mut pb = PathBuilder::new();
        pb.move_to(mx - d, my - d);
        pb.line_to(mx + d, my + d);
        pb.move_to(mx + d, my - d);
        pb.line_to(mx - d, my + d);
        if let Some(path) = pb.finish() {
            let paint = solid(if view.close_hover { TEXT } else { MUTED }, 1.0);
            pix.stroke_path(&path, &paint, &Stroke { width: 1.4 * scale, line_cap: LineCap::Round, ..Default::default() }, Transform::identity(), None);
        }
    }
    if let Some(label) = view.button {
        let (x, y, w, h) = button_rect(assets, label);
        let (x, y, w, h) = (x * scale, y * scale, w * scale, h * scale);
        if view.button_hover {
            let bw = w.ceil() as u32 + 2;
            let bh = h.ceil() as u32 + 2;
            if let (Some(path), Some(mut shape)) = (rounded(1.0, 1.0, w, h, h / 2.0), Pixmap::new(bw, bh)) {
                fill(&mut shape, &path, &solid((1.0, 1.0, 1.0), 1.0));
                let mut mask = Mask::new(bw as usize, bh as usize);
                for (i, px) in shape.data().chunks_exact(4).enumerate() {
                    mask.data[i] = px[3] as f32 / 255.0;
                }
                let (bx, by) = ((x - 1.0).round() as i32, (y - 1.0).round() as i32);
                glow(&mut pix, &mask, bx, by, (26.0 * scale) as usize, 0.9, GOLD);
                glow(&mut pix, &mask, bx, by, (9.0 * scale) as usize, 0.75, GOLD);
            }
        }
        if let Some(path) = rounded(x, y, w, h, h / 2.0) {
            fill(&mut pix, &path, &solid(if view.button_hover { (0.969, 0.761, 0.361) } else { GOLD }, 1.0));
        }
        let mask = text_mask(&assets.semi, 13.5 * scale, label);
        let tx = (cx - mask.w as f32 / 2.0).round() as i32;
        let ty = (y + h / 2.0 - mask.h as f32 / 2.0).round() as i32;
        composite(&mut pix, &mask, tx, ty, 1.0, |_| INK);
    }
    if let Some(value) = view.progress {
        let w = PROGRESS_WIDTH * scale;
        let h = 3.0 * scale;
        let x = cx - w / 2.0;
        let y = ACTION_CENTER * scale - h / 2.0;
        if let Some(track) = rounded(x, y, w, h, h / 2.0) {
            fill(&mut pix, &track, &solid((1.0, 1.0, 1.0), 0.1));
        }
        let fw = (w * value.clamp(0.0, 1.0)).max(h);
        for i in (1..=6).rev() {
            let grow = i as f32 * 1.6 * scale;
            if let Some(path) = rounded(x - grow, y - grow, fw + grow * 2.0, h + grow * 2.0, h / 2.0 + grow) {
                fill(&mut pix, &path, &solid(GOLD, 0.035 * (1.0 - i as f32 / 7.0)));
            }
        }
        if let Some(bar) = rounded(x, y, fw, h, h / 2.0) {
            fill(&mut pix, &bar, &solid(GOLD, 1.0));
        }
    }
    if !view.meta.is_empty() {
        centered_text(&mut pix, &assets.regular, 12.0 * scale, view.meta, cx, META_TOP * scale, if view.meta_warn { 1.0 } else { 0.85 }, |_| if view.meta_warn { GOLD_LIGHT } else { MUTED });
    }
    pix
}
