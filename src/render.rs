use crate::{geometry, model::*};
use anyhow::{Context, Result, ensure};
use resvg::{tiny_skia, usvg};
use serde_json::{Value as V, json};
use std::fmt::Write;

fn esc(t: &str) -> String {
    t.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn color<'a>(doc: &'a V, value: &'a str) -> &'a str {
    let c = if let Some(token) = value.strip_prefix('$') {
        s(&doc["colors"], token)
    } else {
        value
    };
    if c.starts_with('#')
        && matches!(c.len(), 4 | 5 | 7 | 9)
        && c[1..].bytes().all(|v| v.is_ascii_hexdigit())
    {
        c
    } else {
        "none"
    }
}
fn font(n: &V) -> &str {
    let name = s(n, "font");
    if name.is_empty()
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || c == ' ' || c == '-')
    {
        "Arial"
    } else {
        name
    }
}
fn width_of(n: &V, text: &str) -> f64 {
    let size = f(n, "fontSize", 16.);
    text.chars()
        .map(|c| {
            size * match c {
                ' ' | '.' | ',' | 'i' | 'l' | '!' => 0.28,
                'ш' | 'щ' | 'м' | 'w' | 'm' => 0.78,
                v if v.is_uppercase() => 0.69,
                _ => 0.55,
            } + num(n, "spacing")
        })
        .sum()
}
pub fn resize_text(n: &mut V, props: &V) {
    let mode = s(n, "textResize");
    if !matches!(mode, "WIDTH_AND_HEIGHT" | "HEIGHT") {
        return;
    }
    if mode == "WIDTH_AND_HEIGHT" && !yes(n, "fillW") && props.get("w").is_none() {
        let w = s(n, "text")
            .split('\n')
            .map(|l| width_of(n, l))
            .fold(0., f64::max);
        n["w"] = serde_json::json!(w.ceil().clamp(1., 100000.))
    }
    if props.get("h").is_none() && !yes(n, "fillH") {
        let height = text_lines(n).len() as f64 * f(n, "lineHeight", f(n, "fontSize", 16.) * 1.22);
        n["h"] = serde_json::json!(height.ceil().clamp(1., 100000.));
    }
}
fn text_lines(n: &V) -> Vec<String> {
    let mut lines = Vec::new();
    for line in s(n, "text").split('\n') {
        if !yes(n, "wrap") {
            lines.push(line.to_string());
            continue;
        }
        let mut row = String::new();
        let mut width = 0.;
        for word in line.split_inclusive(' ') {
            let next = width_of(n, word);
            if width + next > num(n, "w") && !row.is_empty() {
                lines.push(std::mem::take(&mut row));
                width = 0.
            }
            row.push_str(word);
            width += next;
        }
        lines.push(row);
    }
    lines
}
fn run_at(n: &V, index: u64) -> Option<&V> {
    let runs = n["runs"].as_array()?;
    let pos = runs.partition_point(|r| r["start"].as_u64().unwrap_or(0) <= index);
    pos.checked_sub(1)
        .and_then(|i| runs.get(i))
        .filter(|r| r["end"].as_u64().unwrap_or(0) > index)
}
fn cached_text(doc: &V, n: &V, serial: usize, attrs: &str, out: &mut String) -> Result<()> {
    let cache = &n["figText"];
    let defs = cache["paths"].as_array().context("Нет контуров текста")?;
    let glyphs = cache["glyphs"].as_array().context("Нет позиций символов")?;
    write!(
        out,
        r#"<g {attrs}><title>{}</title><defs>"#,
        esc(s(n, "text"))
    )?;
    for (i, d) in defs.iter().enumerate() {
        write!(
            out,
            r#"<path id="g{serial}p{i}" d="{}"/>"#,
            esc(d.as_str().unwrap_or_default())
        )?;
    }
    out.push_str("</defs>");
    for g in glyphs {
        let i = g[0].as_u64().unwrap_or(0);
        let x = g[1].as_f64().unwrap_or(0.);
        let y = g[2].as_f64().unwrap_or(0.);
        let size = g[3].as_f64().unwrap_or(1.).clamp(0.1, 10000.);
        let rotation = g[4].as_f64().unwrap_or(0.);
        let offset = g[5].as_u64().unwrap_or(0);
        let mut extra = String::new();
        if let Some(run) = run_at(n, offset).filter(|r| r["fill"].is_string()) {
            write!(extra, r#" fill="{}""#, color(doc, s(run, "fill")))?;
        }
        if n["stroke"].is_string() {
            let width = f(n, "strokeWidth", 1.) / size
                * if n["strokeAlign"] == "OUTSIDE" {
                    2.
                } else {
                    1.
                };
            write!(
                extra,
                r#" stroke-width="{width}" paint-order="stroke fill""#
            )?;
        }
        write!(
            out,
            r##"<use xlink:href="#g{serial}p{i}" transform="translate({x} {y}) rotate({rotation}) scale({size} -{size})"{extra}/>"##
        )?;
    }
    out.push_str("</g>");
    Ok(())
}
fn styled_line(doc: &V, n: &V, text: &str, mut offset: u64) -> String {
    if n.get("runs").is_none() {
        return esc(text);
    }
    let mut res = String::new();
    let mut old = None;
    for c in text.chars() {
        let run = run_at(n, offset);
        if run != old {
            if old.is_some() {
                res.push_str("</tspan>")
            }
            if let Some(r) = run {
                res.push_str("<tspan");
                if r["fill"].is_string() {
                    let _ = write!(res, r#" fill="{}""#, color(doc, s(r, "fill")));
                }
                if let Some(w) = r["weight"].as_f64() {
                    let _ = write!(res, r#" font-weight="{w}""#);
                }
                if let Some(h) = r["fontSize"].as_f64() {
                    let _ = write!(res, r#" font-size="{h}""#);
                }
                if yes(r, "italic") {
                    res.push_str(" font-style=\"italic\"")
                }
                if yes(r, "underline") {
                    res.push_str(" text-decoration=\"underline\"")
                }
                res.push('>');
            }
            old = run;
        }
        res += &esc(&c.to_string());
        offset += c.len_utf16() as u64;
    }
    if old.is_some() {
        res.push_str("</tspan>")
    }
    res
}

fn rot(n: &V) -> String {
    let a = num(n, "rotation");
    let mut result = String::new();
    if a != 0. {
        result = format!(" rotate({a} {} {})", num(n, "w") / 2., num(n, "h") / 2.)
    }
    if yes(n, "flipY") {
        result += &format!(" translate(0 {}) scale(1 -1)", num(n, "h"))
    }
    result
}
pub struct EditorScene {
    pub markup: String,
    roots: Vec<(String, std::ops::Range<usize>)>,
}
impl EditorScene {
    pub fn changes_from(&self, before: &Self) -> Option<V> {
        if self.roots.len() != before.roots.len() {
            return None;
        }
        let mut changes = Vec::new();
        let mut changed_bytes = 0;
        for (index, ((id, range), (old_id, old_range))) in
            self.roots.iter().zip(&before.roots).enumerate()
        {
            if id != old_id {
                return None;
            }
            let markup = &self.markup[range.clone()];
            if markup != &before.markup[old_range.clone()] {
                changed_bytes += markup.len();
                changes.push(json!([index, id, markup]));
            }
        }
        (changed_bytes < self.markup.len().max(1)).then_some(V::Array(changes))
    }
}
struct Paint<'a> {
    image_sizes: std::collections::HashMap<String, (f64, f64)>,
    doc: &'a V,
    buf: String,
    serial: usize,
    replayed: usize,
    editor: bool,
    roots: Option<Vec<(String, std::ops::Range<usize>)>>,
}
impl Paint<'_> {
    // Keep references local to the current stacking context. Re-use previously
    // drawn layers so the blur never affects the foreground or doubles media.
    fn siblings(
        &mut self,
        nodes: &[V],
        reverse: bool,
        depth: usize,
        virtual_node: bool,
        base: Option<usize>,
    ) -> Result<()> {
        let with_blur = nodes
            .iter()
            .any(|c| num(c, "backgroundBlur") > 0. && !yes(c, "hidden"));
        let mut previous: Vec<(String, [f64; 4], usize)> = Vec::new();
        let mut behind = Vec::new();
        for i in 0..nodes.len() {
            let c = &nodes[if reverse { nodes.len() - 1 - i } else { i }];
            if yes(c, "hidden") {
                continue;
            }
            let serial = self.serial + 1;
            let start = self.serial + self.replayed;
            let rect = if with_blur {
                bounds(std::slice::from_ref(c))
            } else {
                [0.; 4]
            };
            behind.clear();
            let blur = num(c, "backgroundBlur").clamp(0., 300.);
            if blur > 0. {
                if let Some(serial) = base {
                    behind.push(format!("base{serial}"))
                }
                let [x, y, w, h] = rect;
                let pad = blur * 1.5;
                for (id, [a, b, r, t], cost) in &previous {
                    if a + r < x - pad || b + t < y - pad || *a > x + w + pad || *b > y + h + pad {
                        continue;
                    }
                    // Keep the rest of the design usable even if many effects overlap.
                    if self.replayed + cost > 100_000 {
                        break;
                    }
                    self.replayed += cost;
                    behind.push(id.clone());
                }
            }
            let start_byte = self.buf.len();
            self.node(c, false, depth, virtual_node, &behind)?;
            if depth == 0
                && let Some(roots) = &mut self.roots
            {
                roots.push((id(c).into(), start_byte..self.buf.len()));
            }
            if with_blur {
                let [x, y, w, h] = rect;
                let sh = &c["shadow"];
                let margin = num(c, "strokeWidth").abs()
                    + 2. * (num(c, "blur").abs() + num(sh, "blur").abs())
                    + num(sh, "x").abs().max(num(sh, "y").abs());
                previous.push((
                    format!("layer{serial}"),
                    [x - margin, y - margin, w + 2. * margin, h + 2. * margin],
                    self.serial + self.replayed - start,
                ))
            }
        }
        Ok(())
    }
    fn node(
        &mut self,
        n: &V,
        origin: bool,
        depth: usize,
        virtual_node: bool,
        behind: &[String],
    ) -> Result<()> {
        if yes(n, "hidden") {
            return Ok(());
        }
        self.serial += 1;
        ensure!(
            depth < 60 && self.serial < 100000 && self.buf.len() < 100_000_000,
            "Слишком сложный макет или рекурсия компонентов"
        );
        let u = self.serial;
        let (w, h) = (num(n, "w"), num(n, "h"));
        let (x, y) = if origin {
            (0., 0.)
        } else {
            (num(n, "x"), num(n, "y"))
        };
        let radius = num(n, "radius").clamp(0., w.min(h) / 2.);
        let label = if self.editor && !virtual_node {
            format!(" data-node=\"{}\"", id(n))
        } else {
            String::new()
        };
        let op = f(n, "opacity", 1.).clamp(0., 1.);
        let transform = if origin { String::new() } else { rot(n) };
        let out = &mut self.buf;
        write!(
            out,
            r#"<g{label} id="layer{u}" transform="translate({x} {y}){transform}" opacity="{op}">"#
        )?;
        let mut fill = color(self.doc, s(n, "fill")).to_owned();
        if n["gradient"].is_object() {
            let g = &n["gradient"];
            let angle = num(g, "angle").to_radians();
            let (dx, dy) = (angle.sin() / 2., -angle.cos() / 2.);
            let tag = if let Some(c) = g["radial"].as_array().filter(|v| v.len() == 3) {
                write!(
                    out,
                    r#"<defs><radialGradient id="gr{u}" cx="{}" cy="{}" r="{}">"#,
                    c[0].as_f64().unwrap_or(0.5),
                    c[1].as_f64().unwrap_or(0.5),
                    c[2].as_f64().unwrap_or(0.5)
                )?;
                "radialGradient"
            } else {
                let mut coords = [0.5 - dx, 0.5 - dy, 0.5 + dx, 0.5 + dy];
                if let Some(ends) = g["ends"].as_array() {
                    for (axis, v) in coords.iter_mut().zip(ends) {
                        *axis = v.as_f64().unwrap_or(*axis)
                    }
                }
                let [x1, y1, x2, y2] = coords;
                write!(
                    out,
                    r#"<defs><linearGradient id="gr{u}" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}">"#
                )?;
                "linearGradient"
            };
            if let Some(stops) = g["stops"].as_array() {
                for a in stops {
                    write!(
                        out,
                        r#"<stop offset="{}" stop-color="{}" stop-opacity="{}"/>"#,
                        num(a, "at").clamp(0., 1.),
                        color(self.doc, s(a, "color")),
                        f(a, "opacity", 1.)
                    )?
                }
            } else {
                write!(
                    out,
                    r#"<stop stop-color="{fill}"/><stop offset="1" stop-color="{}"/>"#,
                    color(self.doc, s(g, "end"))
                )?
            }
            write!(out, "</{tag}></defs>")?;
            fill = format!("url(#gr{u})");
        }
        let mut attrs = format!(
            r#"fill="{fill}" fill-opacity="{}""#,
            f(n, "fillOpacity", 1.)
        );
        let stroke = color(self.doc, s(n, "stroke"));
        if stroke != "none" {
            write!(
                attrs,
                r#" stroke="{stroke}" stroke-width="{}" stroke-linecap="round" stroke-linejoin="round""#,
                f(n, "strokeWidth", 1.)
            )?;
            write!(attrs, r#" stroke-opacity="{}""#, f(n, "strokeOpacity", 1.))?;
            if num(n, "dash") > 0. {
                write!(attrs, r#" stroke-dasharray="{}""#, num(n, "dash"))?
            }
        }
        let shadow = &n["shadow"];
        let fx = shadow.is_object() || num(n, "blur") > 0.;
        if fx {
            write!(
                out,
                r#"<defs><filter id="fx{u}" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB">"#
            )?;
            if shadow.is_object() {
                write!(
                    out,
                    r#"<feDropShadow dx="{}" dy="{}" stdDeviation="{}" flood-color="{}" flood-opacity="{}"/>"#,
                    num(shadow, "x"),
                    num(shadow, "y"),
                    num(shadow, "blur").clamp(0., 300.) / 2.,
                    color(self.doc, s(shadow, "color")),
                    f(shadow, "opacity", 0.22)
                )?
            }
            if num(n, "blur") > 0. {
                write!(
                    out,
                    r#"<feGaussianBlur stdDeviation="{}"/>"#,
                    num(n, "blur").min(200.) / 2.
                )?
            }
            write!(out, r#"</filter></defs><g filter="url(#fx{u})">"#)?;
        }
        let rect = format!(r#"width="{w}" height="{h}" rx="{radius}""#);
        let shape = if let Some(values) = n["radii"].as_array().filter(|v| v.len() == 4) {
            let mut r = [0.; 4];
            for (dest, val) in r.iter_mut().zip(values) {
                *dest = val.as_f64().unwrap_or(0.).clamp(0., w.min(h) * 0.5)
            }
            let [a, b, c, d] = r;
            format!(
                r#"<path d="M{a} 0H{}A{b} {b} 0 0 1 {w} {b}V{}A{c} {c} 0 0 1 {} {h}H{d}A{d} {d} 0 0 1 0 {}V{a}A{a} {a} 0 0 1 {a} 0Z""#,
                w - b,
                h - c,
                w - c,
                h - d
            )
        } else {
            format!("<rect {rect}")
        };
        if !behind.is_empty() {
            let blur = num(n, "backgroundBlur").clamp(0., 300.) / 2.;
            let pad = blur * 3.;
            let outline = match ty(n) {
                "ellipse" => format!(
                    r#"<ellipse cx="{0}" cy="{1}" rx="{0}" ry="{1}""#,
                    w / 2.,
                    h / 2.
                ),
                "path" | "star" | "polygon" => {
                    let (sx, sy) = geometry::scale(n);
                    format!(
                        r#"<path transform="scale({sx} {sy})" d="{}""#,
                        esc(&geometry::path(n))
                    )
                }
                _ => shape.clone(),
            };
            write!(
                out,
                r#"<defs><clipPath id="bc{u}">{outline}/></clipPath><filter id="bf{u}" filterUnits="userSpaceOnUse" x="{0}" y="{0}" width="{1}" height="{2}" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="{blur}"/></filter></defs><g pointer-events="none" clip-path="url(#bc{u})"><g filter="url(#bf{u})">"#,
                -pad,
                w + pad * 2.,
                h + pad * 2.
            )?;
            // Move the previous siblings into the local coordinate system.
            let flip = if yes(n, "flipY") {
                format!("translate(0 {h}) scale(1 -1)")
            } else {
                String::new()
            };
            write!(
                out,
                r#"<g transform="{flip} rotate({} {} {}) translate({} {})">"#,
                -num(n, "rotation"),
                w / 2.,
                h / 2.,
                -x,
                -y
            )?;
            for target in behind {
                write!(out, r##"<use xlink:href="#{target}"/>"##)?;
            }
            out.push_str("</g></g></g>");
        }
        let clip = yes(n, "clip")
            || ty(n) == "image" && (radius > 0. || n["radii"].is_array() || !self.editor);
        let mask = if yes(n, "mask") {
            kids(n)
                .first()
                .filter(|c| matches!(ty(c), "rect" | "ellipse" | "polygon" | "star" | "path"))
        } else {
            None
        };
        if let Some(m) = mask {
            let (sx, sy) = geometry::scale(m);
            let d = esc(&geometry::path(m));
            write!(
                out,
                r#"<defs><clipPath id="mask{u}"><path clip-rule="evenodd" transform="translate({} {}){} scale({sx} {sy})" d="{d}"/></clipPath></defs>"#,
                num(m, "x"),
                num(m, "y"),
                rot(m)
            )?;
        }
        if clip {
            write!(
                out,
                r#"<defs><clipPath id="cp{u}">{shape}/></clipPath></defs>"#
            )?
        }
        let base = kids(n)
            .iter()
            .any(|c| num(c, "backgroundBlur") > 0.)
            .then_some(u);
        if base.is_some() {
            write!(out, r#"<g id="base{u}">"#)?
        }
        match ty(n) {
            "ellipse" => write!(
                out,
                r#"<ellipse cx="{0}" cy="{1}" rx="{0}" ry="{1}" {attrs}/>"#,
                w / 2.,
                h / 2.
            )?,
            "text" if n["figText"].is_object() && n["figText"]["base"] == n["text"] => {
                cached_text(self.doc, n, u, &attrs, out)?
            }
            "text" => {
                let size = f(n, "fontSize", 16.).clamp(0.1, 10000.);
                let line = f(n, "lineHeight", size * 1.22);
                let (anchor, left) = match s(n, "textAlign") {
                    "center" => ("middle", w / 2.),
                    "right" => ("end", w),
                    _ => ("start", 0.),
                };
                write!(
                    out,
                    r#"<text {attrs} font-family="{}, DejaVu Sans, sans-serif" font-weight="{}" font-size="{size}" letter-spacing="{}" text-anchor="{anchor}" font-style="{}" text-decoration="{}" xml:space="preserve">"#,
                    font(n),
                    f(n, "weight", 400.),
                    num(n, "spacing"),
                    if yes(n, "italic") { "italic" } else { "normal" },
                    if yes(n, "underline") {
                        "underline"
                    } else {
                        "none"
                    }
                )?;
                let lines = text_lines(n);
                let top = match s(n, "textVertical") {
                    "center" => (h - lines.len() as f64 * line) / 2.,
                    "bottom" => h - lines.len() as f64 * line,
                    _ => 0.,
                };
                let mut offset = 0;
                for (i, l) in lines.iter().enumerate() {
                    write!(
                        out,
                        r#"<tspan x="{left}" y="{}">{}</tspan>"#,
                        top + size * 0.84 + (line - size * 1.22) / 2. + i as f64 * line,
                        format_args!(
                            "{}{}",
                            if yes(n, "bullets") { "• " } else { "" },
                            styled_line(self.doc, n, l, offset)
                        )
                    )?;
                    offset += l.encode_utf16().count() as u64;
                    if lines.get(i + 1).is_some()
                        && s(n, "text").encode_utf16().nth(offset as usize) == Some(10)
                    {
                        offset += 1
                    }
                }
                out.push_str("</text>");
            }
            "line" | "arrow" | "star" | "polygon" | "path" => {
                let (sx, sy) = geometry::scale(n);
                let d = geometry::path(n);
                ensure!(
                    d.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b" .-,+\n\t\r".contains(&b)),
                    "Неверный SVG-контур"
                );
                write!(
                    out,
                    r#"<path transform="scale({sx} {sy})" fill-rule="{}" d="{d}" {attrs}/>"#,
                    if yes(n, "nonzero") {
                        "nonzero"
                    } else {
                        "evenodd"
                    }
                )?;
            }
            "instance" if !yes(n, "linked") => {
                if let Some(m) = named(self.doc, s(n, "master")).filter(|m| ty(m) == "component") {
                    write!(
                        out,
                        r#"<g transform="scale({} {})">"#,
                        w / num(m, "w"),
                        h / num(m, "h")
                    )?;
                    if n["overrides"].is_object() {
                        let mut instance = n.clone();
                        instance["w"] = m["w"].clone();
                        instance["h"] = m["h"].clone();
                        let copy =
                            materialize(self.doc, &instance).context("Нет главного компонента")?;
                        self.node(&copy, true, depth + 1, true, &[])?;
                    } else {
                        self.node(m, true, depth + 1, true, &[])?
                    }
                    self.buf.push_str("</g>")
                } else {
                    write!(
                        out,
                        r##"<rect {rect} fill="#ECE6FF" stroke="#9255E8" stroke-dasharray="5 4"/>"##
                    )?
                }
            }
            "image" => {}
            _ => write!(out, r#"{shape} {attrs}/>"#)?,
        }
        if base.is_some() {
            self.buf.push_str("</g>")
        }
        if clip {
            write!(self.buf, r#"<g clip-path="url(#cp{u})">"#)?
        }
        if ty(n) == "image" {
            let fit = match s(n, "fit") {
                "contain" => "xMidYMid meet",
                "stretch" => "none",
                _ => "xMidYMid slice",
            };
            let src = s(n, "src");
            if let Some(key) = src.strip_prefix("asset:") {
                if self.editor {
                    write!(
                        self.buf,
                        r#"<image width="{w}" height="{h}" preserveAspectRatio="{fit}" data-asset="{}"/>"#,
                        esc(key)
                    )?;
                } else {
                    use base64::{Engine, engine::general_purpose::STANDARD};
                    let (iw, ih) = if let Some(&size) = self.image_sizes.get(key) {
                        size
                    } else {
                        let data = s(&self.doc["images"], key);
                        let raw = data.split_once(',').context("Нет данных изображения")?.1;
                        let size = STANDARD
                            .decode(raw)
                            .ok()
                            .and_then(|bytes| imagesize::blob_size(&bytes).ok());
                        let (iw, ih) = size
                            .map(|v| (v.width.max(1) as f64, v.height.max(1) as f64))
                            .unwrap_or((w.max(1.), h.max(1.)));
                        self.image_sizes.insert(key.to_owned(), (iw, ih));
                        write!(
                            self.buf,
                            r#"<defs><image id="img-{key}" width="{iw}" height="{ih}" preserveAspectRatio="none" xlink:href="{}"/></defs>"#,
                            esc(data)
                        )?;
                        (iw, ih)
                    };
                    let (sw, sh) = (w / iw, h / ih);
                    let scale = if fit.ends_with("meet") {
                        sw.min(sh)
                    } else {
                        sw.max(sh)
                    };
                    let (sx, sy) = if fit == "none" {
                        (sw, sh)
                    } else {
                        (scale, scale)
                    };
                    write!(
                        self.buf,
                        r##"<use xlink:href="#img-{key}" transform="translate({} {}) scale({sx} {sy})"/>"##,
                        (w - iw * sx) * 0.5,
                        (h - ih * sy) * 0.5
                    )?;
                }
            } else {
                write!(
                    self.buf,
                    r#"<image width="{w}" height="{h}" preserveAspectRatio="{fit}" xlink:href="{}"/>"#,
                    esc(src)
                )?
            }
        }
        if mask.is_some() {
            write!(self.buf, r#"<g clip-path="url(#mask{u})">"#)?
        }
        let visible = &kids(n)[usize::from(mask.is_some())..];
        self.siblings(visible, yes(n, "reverseZ"), depth + 1, virtual_node, base)?;
        if mask.is_some() {
            self.buf.push_str("</g>")
        }
        if clip {
            self.buf.push_str("</g>")
        }
        if fx {
            self.buf.push_str("</g>")
        }
        self.buf.push_str("</g>");
        Ok(())
    }
}
pub fn scene(doc: &V, node: &V, editor: bool) -> Result<String> {
    Ok(render_scene(doc, node, editor, false)?.markup)
}
pub fn editor_scene(doc: &V, page: &V) -> Result<EditorScene> {
    render_scene(doc, page, true, true)
}
fn render_scene(doc: &V, node: &V, editor: bool, track_roots: bool) -> Result<EditorScene> {
    let mut paint = Paint {
        image_sizes: Default::default(),
        doc,
        buf: String::new(),
        editor,
        serial: 0,
        replayed: 0,
        roots: track_roots.then(Vec::new),
    };
    let [x, y, w, h] = if ty(node) == "page" {
        paint.siblings(kids(node), false, 0, false, None)?;
        if editor { [0.; 4] } else { bounds(kids(node)) }
    } else {
        paint.node(node, true, 0, false, &[])?;
        [0., 0., num(node, "w"), num(node, "h")]
    };
    if editor {
        return Ok(EditorScene {
            markup: paint.buf,
            roots: paint.roots.unwrap_or_default(),
        });
    }
    Ok(EditorScene {
        markup: format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{w}" height="{h}" viewBox="{x} {y} {w} {h}">{}</svg>"#,
            paint.buf
        ),
        roots: Vec::new(),
    })
}
pub fn parse_svg(svg: &str) -> Result<usvg::Tree> {
    static FONTS: std::sync::LazyLock<usvg::FontdbResolver> =
        std::sync::LazyLock::new(usvg::FontdbResolver::system);
    let mut resolvers = usvg::Resolvers {
        font: &*FONTS,
        ..Default::default()
    };
    resolvers.image_href.resolve_string = Box::new(|_, _, _| None);
    let opt = usvg::Options {
        font_family: "Arial".into(),
        ..usvg::Options::default()
    };
    Ok(usvg::Tree::from_data(svg.as_bytes(), &opt, &resolvers)?)
}
pub fn png(svg: &str, scale: f64) -> Result<Vec<u8>> {
    raster(svg, scale.clamp(0.05, 8.))
}
pub fn raster(svg: &str, scale: f64) -> Result<Vec<u8>> {
    let tree = parse_svg(svg)?;
    let scale = scale as f32;
    let (w, h) = (
        (tree.size().width() * scale).round().max(1.) as u32,
        (tree.size().height() * scale).round().max(1.) as u32,
    );
    ensure!(
        w <= 16384 && h <= 16384 && w * h <= 40000000,
        "Слишком большое изображение. Выберите один фрейм или уменьшите масштаб."
    );
    let mut pixmap = tiny_skia::Pixmap::new(w, h).context("Недостаточно памяти")?;
    resvg::render(
        &tree,
        tiny_skia::Transform::from_scale(scale, scale),
        &mut pixmap.as_mut(),
    );
    Ok(pixmap.encode_png()?)
}
pub fn css(d: &V, n: &V) -> String {
    let mut out = format!(
        "width: {}px;\nheight: {}px;\nbox-sizing: border-box;\n",
        num(n, "w"),
        num(n, "h")
    );
    let fill = color(d, s(n, "fill"));
    if ty(n) == "text" {
        let text_align = match s(n, "textAlign") {
            "right" => "right",
            "center" => "center",
            _ => "left",
        };
        let size = f(n, "fontSize", 16.);
        out += &format!(
            "color: {fill};\nfont-family: '{}', sans-serif;\nfont-size: {size}px;\nfont-weight: {};\nline-height: {}px;\nletter-spacing: {}px;\ntext-align: {text_align};\nwhite-space: {};\n",
            font(n),
            f(n, "weight", 400.),
            f(n, "lineHeight", size * 1.22),
            num(n, "spacing"),
            if yes(n, "wrap") { "pre-wrap" } else { "pre" }
        );
        if yes(n, "italic") {
            out += "font-style: italic;\n"
        }
        if yes(n, "underline") {
            out += "text-decoration: underline;\n"
        }
    } else if n["gradient"].is_object() {
        let g = &n["gradient"];
        let stops = if let Some(st) = g["stops"].as_array() {
            st.iter()
                .map(|v| format!("{} {}%", color(d, s(v, "color")), num(v, "at") * 100.))
                .collect::<Vec<_>>()
                .join(", ")
        } else {
            format!("{fill}, {}", color(d, s(g, "end")))
        };
        out += &format!(
            "background: linear-gradient({}deg, {stops});\n",
            num(g, "angle")
        )
    } else if fill != "none" {
        out += &format!("background: {fill};\n")
    }
    if ty(n) == "ellipse" {
        out += "border-radius: 50%;\n"
    } else if num(n, "radius") > 0. {
        out += &format!("border-radius: {}px;\n", num(n, "radius"))
    }
    let stroke = color(d, s(n, "stroke"));
    if stroke != "none" {
        out += &format!("border: {}px solid {stroke};\n", f(n, "strokeWidth", 1.))
    }
    if yes(n, "clip") {
        out += "overflow: hidden;\n"
    }
    if num(n, "rotation") != 0. {
        out += &format!("transform: rotate({}deg);\n", num(n, "rotation"))
    }
    if f(n, "opacity", 1.) != 1. {
        out += &format!("opacity: {};\n", num(n, "opacity"))
    }
    if num(n, "backgroundBlur") > 0. {
        out += &format!(
            "backdrop-filter: blur({}px);\n",
            num(n, "backgroundBlur") / 2.
        );
    }
    if n["shadow"].is_object() {
        let sh = &n["shadow"];
        let c = color(d, s(sh, "color"));
        out += &format!(
            "box-shadow: {}px {}px {}px color-mix(in srgb, {c} {}%, transparent);\n",
            num(sh, "x"),
            num(sh, "y"),
            num(sh, "blur"),
            f(sh, "opacity", 0.22) * 100.
        )
    }
    for (field, property) in [
        ("minW", "min-width"),
        ("minH", "min-height"),
        ("maxW", "max-width"),
        ("maxH", "max-height"),
    ] {
        if let Some(v) = n[field].as_f64() {
            out += &format!("{property}: {v}px;\n")
        }
    }
    let [l, t, r, b] = crate::layout::padding(n);
    if matches!(s(n, "layout"), "row" | "column") {
        let pos = |v: &str| match v {
            "center" => "center",
            "end" => "flex-end",
            "between" => "space-between",
            "stretch" => "stretch",
            "baseline" => "baseline",
            _ => "flex-start",
        };
        let gap = num(n, "gap");
        let line = f(n, "lineGap", gap);
        let (row_gap, col_gap) = if n["layout"] == "row" {
            (line, gap)
        } else {
            (gap, line)
        };
        out += &format!(
            "display: flex;\nflex-direction: {};\nrow-gap: {row_gap}px;\ncolumn-gap: {col_gap}px;\npadding: {t}px {r}px {b}px {l}px;\nalign-items: {};\njustify-content: {};\n",
            s(n, "layout"),
            pos(s(n, "align")),
            pos(s(n, "justify"))
        );
        if yes(n, "layoutWrap") {
            out += &format!(
                "flex-wrap: wrap;\nalign-content: {};\n",
                pos(s(n, "alignContent"))
            )
        }
    } else if n["layout"] == "grid" {
        out += &format!(
            "display: grid;\ngrid-template-columns: repeat({}, 1fr);\ngrid-template-rows: repeat({}, 1fr);\ngap: {}px {}px;\npadding: {t}px {r}px {b}px {l}px;\n",
            num(n, "gridColumns").max(1.),
            num(n, "gridRows").max(1.),
            num(n, "gridRowGap"),
            num(n, "gridColumnGap")
        )
    }
    out
}
fn html_flow_style(style: &mut String, n: &V, parent: Option<&V>) -> Result<()> {
    let layout = parent.map(|node| s(node, "layout"));
    let fixed = yes(n, "absolute");
    if parent.is_none() {
        let w = num(n, "w").max(1.);
        let maximum = f(n, "maxW", w);
        let [left, _, right, _] = crate::layout::padding(n);
        write!(
            style,
            "width:100%;max-width:{maximum}px;margin-inline:auto;padding-left:min({left}px,{}%);padding-right:min({right}px,{}%);",
            left * 100. / w,
            right * 100. / w,
        )?;
    }
    if let Some(minimum) = n["minW"].as_f64() {
        write!(style, "min-width:min(100%,{minimum}px);")?;
    }
    if yes(n, "hugH") && matches!(s(n, "layout"), "row" | "column" | "grid") {
        style.push_str("height:auto;");
    }
    if yes(n, "hugW") && !yes(n, "fillW") && matches!(s(n, "layout"), "row" | "column" | "grid") {
        style.push_str("width:fit-content;max-width:100%;");
    }
    if ty(n) == "text" {
        if matches!(s(n, "textResize"), "HEIGHT" | "WIDTH_AND_HEIGHT") {
            style.push_str("height:auto;");
        }
        if yes(n, "wrap") {
            style.push_str("overflow-wrap:anywhere;");
        }
    }
    if fixed {
        return Ok(());
    }
    match layout {
        Some("row") => {
            if yes(n, "fillW") && parent.is_some_and(|p| !yes(p, "hugW")) {
                write!(
                    style,
                    "width:auto;flex:{} 1 0px;",
                    f(n, "grow", 1.).max(0.01)
                )?;
                if !n["minW"].is_number() {
                    style.push_str("min-width:0;");
                }
            }
            if yes(n, "fillH") {
                style.push_str("height:auto;align-self:stretch;");
            }
        }
        Some("column") => {
            if yes(n, "fillH") && parent.is_some_and(|p| !yes(p, "hugH")) {
                write!(
                    style,
                    "height:auto;flex:{} 1 0px;",
                    f(n, "grow", 1.).max(0.01)
                )?;
            }
            if yes(n, "fillW") {
                style.push_str("width:auto;align-self:stretch;");
            }
        }
        Some("grid") => {
            if yes(n, "fillW") {
                style.push_str("width:auto;justify-self:stretch;");
            }
            if yes(n, "fillH") {
                style.push_str("height:auto;align-self:stretch;");
            }
            for (field, span, property) in [
                ("gridColumn", "colSpan", "grid-column"),
                ("gridRow", "rowSpan", "grid-row"),
            ] {
                let span = n[span].as_u64().unwrap_or(1).max(1);
                if let Some(i) = n[field].as_u64() {
                    write!(style, "{property}:{} / span {span};", i.saturating_add(1))?;
                } else if span > 1 {
                    write!(style, "{property}:span {span};")?;
                }
            }
        }
        _ => {}
    }
    let alignment = match s(n, "alignSelf") {
        "start" => "flex-start",
        "center" => "center",
        "end" => "flex-end",
        "stretch" => "stretch",
        "baseline" => "baseline",
        _ => "",
    };
    if !alignment.is_empty() && matches!(layout, Some("row" | "column")) {
        write!(style, "align-self:{alignment};")?;
    }
    Ok(())
}

pub fn html(d: &V, n: &V) -> Result<String> {
    fn write_node(
        out: &mut String,
        d: &V,
        n: &V,
        parent: Option<&V>,
        responsive: bool,
        found_filter: &mut bool,
    ) -> Result<()> {
        if yes(n, "hidden") {
            return Ok(());
        }
        let flow = parent.is_none_or(|p| matches!(s(p, "layout"), "row" | "column" | "grid"));
        let mut style = if flow && !yes(n, "absolute") {
            "position:relative;flex-shrink:0;".to_string()
        } else {
            format!(
                "position:absolute;left:{}px;top:{}px;",
                num(n, "x"),
                num(n, "y")
            )
        };
        let raster_source = if responsive && ty(n) == "image" {
            let src = s(n, "src");
            let data = src
                .strip_prefix("asset:")
                .map_or(src, |key| s(&d["images"], key));
            data.starts_with("data:image/").then_some(data)
        } else {
            None
        };
        let vector = raster_source.is_none()
            && (yes(n, "mask")
                || (ty(n) == "instance" && !yes(n, "linked"))
                || matches!(
                    ty(n),
                    "path" | "star" | "polygon" | "line" | "arrow" | "image"
                ));
        if !vector {
            style += &css(d, n);
        } else {
            write!(
                style,
                "width:{}px;height:{}px;transform:rotate({}deg);",
                num(n, "w"),
                num(n, "h"),
                num(n, "rotation")
            )?;
        }
        if responsive {
            html_flow_style(&mut style, n, parent)?;
        }
        if raster_source.is_some() {
            style.push_str("overflow:hidden;");
        }
        let filter = &n["exportFilter"];
        let target = s(filter, "target");
        let value = s(filter, "value");
        let is_filter = !target.is_empty() && !value.is_empty();
        let tag = if is_filter {
            *found_filter = true;
            "button"
        } else {
            match s(n, "exportTag") {
                tag @ ("main" | "header" | "footer" | "section" | "article" | "nav" | "h1"
                | "h2" | "h3" | "p" | "span") => tag,
                _ => "div",
            }
        };
        write!(
            out,
            "<{tag} id=\"forma-{}\" data-layer=\"{}\" style=\"{}\"",
            esc(id(n)),
            esc(s(n, "name")),
            esc(&style.replace('\n', ""))
        )?;
        if is_filter {
            write!(
                out,
                " type=\"button\" data-forma-filter=\"{}\" aria-controls=\"forma-{}\" aria-pressed=\"{}\"",
                esc(value),
                esc(target),
                value == "all"
            )?;
        }
        if let Some(category) = n["exportCategory"].as_str() {
            write!(out, " data-forma-category=\"{}\"", esc(category))?;
        }
        if let Some(label) = n["exportLabel"].as_str() {
            write!(out, " aria-label=\"{}\"", esc(label))?;
        }
        out.push('>');
        if let Some(src) = raster_source {
            let fit = match s(n, "fit") {
                "contain" => "contain",
                "stretch" => "fill",
                _ => "cover",
            };
            write!(
                out,
                "<img src=\"{}\" alt=\"{}\" style=\"display:block;width:100%;height:100%;object-fit:{fit}\">",
                esc(src),
                esc(s(n, "name"))
            )?;
        } else if vector {
            let prefix = format!("node-{}-", id(n));
            out.push_str(
                &scene(d, n, false)?
                    .replace("id=\"", &format!("id=\"{prefix}"))
                    .replace("url(#", &format!("url(#{prefix}"))
                    .replace("href=\"#", &format!("href=\"#{prefix}")),
            );
        } else {
            if ty(n) == "text" {
                out.push_str(&esc(s(n, "text")));
            }
            for c in kids(n) {
                write_node(out, d, c, Some(n), responsive, found_filter)?;
            }
        }
        writeln!(out, "</{tag}>")?;
        Ok(())
    }
    let mut out = format!(
        "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{}</title><style>body{{margin:0}}svg{{display:block}}:where(h1,h2,h3,p){{margin:0}}[hidden]{{display:none!important}}[data-forma-filter]{{appearance:none;cursor:pointer}}[data-forma-filter][aria-pressed=true]{{outline:2px solid currentColor;outline-offset:-2px}}[data-forma-filter]:focus-visible{{outline:2px solid currentColor;outline-offset:3px}}</style>\n",
        esc(s(d, "name"))
    );
    let mut found_filter = false;
    if ty(n) == "page" {
        let [x, y, _, _] = bounds(kids(n));
        write!(
            out,
            "<main style=\"position:relative;left:{}px;top:{}px\">",
            -x, -y
        )?;
        for c in kids(n) {
            write_node(&mut out, d, c, Some(n), false, &mut found_filter)?;
        }
        out += "</main>";
    } else {
        let responsive = yes(n, "fillW") && matches!(s(n, "layout"), "row" | "column" | "grid");
        write_node(&mut out, d, n, None, responsive, &mut found_filter)?;
    }
    if found_filter {
        out.push_str(r#"<script>
document.addEventListener('click', event => {
  const button = event.target.closest('button[data-forma-filter]');
  if (!button) return;
  const target = button.getAttribute('aria-controls');
  const list = document.getElementById(target);
  if (!list) return;
  const value = button.dataset.formaFilter;
  const buttons = Array.from(document.querySelectorAll('button[data-forma-filter]'))
    .filter(other => other.getAttribute('aria-controls') === target);
  const previous = buttons.find(other => other.getAttribute('aria-pressed') === 'true');
  if (previous && previous !== button) {
    for (const property of ['backgroundColor', 'borderColor']) {
      const active = previous.style[property];
      const inactive = button.style[property];
      if (active && inactive) {
        previous.style[property] = inactive;
        button.style[property] = active;
      }
    }
  }
  for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
  for (const item of list.children) {
    if (item.hasAttribute('data-forma-category')) item.hidden = value !== 'all' && item.dataset.formaCategory !== value;
  }
});
</script>"#);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn responsive_html_carries_layout_and_filter_bindings() {
        let doc = blank("Catalog");
        let catalog = json!({
            "id": "catalog", "type": "frame", "exportTag": "main",
            "w": 1440, "h": 1200, "fillW": true, "hugH": true, "layout": "column", "padX": 72,
            "children": [
                {"id":"all","type":"frame","w":60,"h":36,"exportFilter":{"target":"cards","value":"all"}},
                {"id":"cards","type":"frame","w":1296,"h":640,"layout":"row","layoutWrap":true,
                    "fillW":true,"hugH":true,"gap":24,"children":[
                        {"id":"card","type":"instance","linked":true,"w":416,"h":320,
                            "minW":312,"fillW":true,"exportTag":"article","exportCategory":"art","children":[]}
                    ]}
            ]
        });
        let output = html(&doc, &catalog).unwrap();
        for expected in [
            "width:100%;max-width:1440px;",
            "padding-left:min(72px,5%);",
            "flex-wrap: wrap;",
            "min-width:min(100%,312px);width:auto;flex:1 1 0px;",
            r#"data-forma-filter="all" aria-controls="forma-cards" aria-pressed="true""#,
            r#"data-forma-category="art""#,
        ] {
            assert!(output.contains(expected), "{expected}");
        }
    }
    #[test]
    fn background_blur_blends_only_inside_the_foreground() {
        let doc = blank("Glass");
        let page = json!({"type":"page","children":[
          {"id":"left","type":"rect","x":0,"w":50,"h":60,"fill":"#000000"},
          {"id":"right","type":"rect","x":50,"w":50,"h":60,"fill":"#ffffff"},
          {"id":"glass","type":"rect","x":25,"y":10,"w":50,"h":40,"backgroundBlur":10,"fill":"none"}
        ]});
        let svg = scene(&doc, &page, false).unwrap();
        let p = tiny_skia::Pixmap::decode_png(&png(&svg, 1.).unwrap()).unwrap();
        assert_eq!(p.pixel(49, 2).unwrap().red(), 0);
        assert_eq!(p.pixel(50, 2).unwrap().red(), 255);
        let edge = p.pixel(49, 30).unwrap().red();
        assert!(edge > 40 && edge < 180, "blurred edge: {edge}");
    }
}
