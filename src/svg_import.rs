//! Import the normalized usvg tree rather than injecting foreign markup in the UI.
use crate::{model::*, render};
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use resvg::{
    tiny_skia::PathSegment as Seg,
    usvg::{self, Node, Paint},
};
use serde_json::{Value as V, json};
use std::{collections::BTreeMap, fmt::Write};
fn color(c: usvg::Color) -> String {
    format!("#{:02X}{:02X}{:02X}", c.red, c.green, c.blue)
}
fn paint(v: &mut V, p: &Paint) {
    match p {
        Paint::Color(c) => v["fill"] = json!(color(*c)),
        Paint::LinearGradient(g) => {
            let angle = (g.y2() - g.y1()).atan2(g.x2() - g.x1()).to_degrees() + 90.;
            let stops:Vec<V>=g.stops().iter().map(|q|json!({"at":q.offset().get(),"color":color(q.color()),"opacity":q.opacity().get()})).collect();
            if let Some(first) = stops.first() {
                v["fill"] = first["color"].clone();
                v["gradient"] = json!({"angle":angle,"stops":stops})
            }
        }
        Paint::RadialGradient(g) => {
            if let Some(first) = g.stops().first() {
                v["fill"] = json!(color(first.color()))
            }
        }
        _ => {}
    }
}
struct Reader {
    layers: usize,
    issues: BTreeMap<&'static str, usize>,
}
impl Reader {
    fn warn(&mut self, reason: &'static str) {
        *self.issues.entry(reason).or_default() += 1
    }
    fn walk(&mut self, group: &usvg::Group, ox: f32, oy: f32, depth: usize) -> Result<Vec<V>> {
        let mut out = vec![];
        ensure!(depth < 43, "Слишком глубокая вложенность SVG");
        for n in group.children() {
            self.layers += 1;
            ensure!(self.layers < 49500, "Более 49 500 элементов SVG");
            let Some(b) = n.abs_bounding_box() else {
                continue;
            };
            let x = b.x();
            let y = b.y();
            let ts = n.abs_transform();
            let scale = ts.sy.hypot(ts.kx);
            let mut v = json!({"name":n.id(),"x":x-ox,"y":y-oy,"w":b.width().max(0.01),"h":b.height().max(0.01),"fill":"none"});
            match n {
                Node::Group(g) => {
                    if g.clip_path().is_some() || g.mask().is_some() || !g.filters().is_empty() {
                        self.warn("Сложные маски и фильтры SVG упрощены")
                    }
                    v["type"] = json!("group");
                    v["opacity"] = json!(g.opacity().get());
                    v["children"] = V::Array(self.walk(g, x, y, depth + 1)?);
                    if kids(&v).is_empty() {
                        continue;
                    }
                }
                Node::Path(p) => {
                    let path = p
                        .data()
                        .clone()
                        .transform(ts)
                        .context("Не удалось преобразовать контур")?;
                    let mut d = String::new();
                    for seg in path.segments() {
                        match seg {
                            Seg::MoveTo(a) => write!(d, "M{} {}", a.x - x, a.y - y)?,
                            Seg::LineTo(a) => write!(d, "L{} {}", a.x - x, a.y - y)?,
                            Seg::QuadTo(a, b) => {
                                write!(d, "Q{} {} {} {}", a.x - x, a.y - y, b.x - x, b.y - y)?
                            }
                            Seg::CubicTo(a, b, c) => write!(
                                d,
                                "C{} {} {} {} {} {}",
                                a.x - x,
                                a.y - y,
                                b.x - x,
                                b.y - y,
                                c.x - x,
                                c.y - y
                            )?,
                            Seg::Close => d.push('Z'),
                        }
                    }
                    v["d"] = V::String(d);
                    v["type"] = json!("path");
                    v["hidden"] = json!(!p.is_visible());
                    if let Some(fill) = p.fill() {
                        paint(&mut v, fill.paint());
                        v["fillOpacity"] = json!(fill.opacity().get());
                        if matches!(fill.paint(), Paint::Pattern(_) | Paint::RadialGradient(_)) {
                            self.warn("Радиальные градиенты и узоры SVG упрощены")
                        }
                    }
                    if let Some(stroke) = p.stroke() {
                        v["strokeWidth"] = json!(stroke.width().get() * scale);
                        if let Paint::Color(c) = stroke.paint() {
                            v["stroke"] = json!(color(*c))
                        } else {
                            self.warn("Градиент обводки SVG не перенесён")
                        }
                    }
                }
                Node::Text(t) => {
                    let text = t
                        .chunks()
                        .iter()
                        .map(|c| c.text())
                        .collect::<Vec<_>>()
                        .join("\n");
                    v["type"] = json!("text");
                    v["text"] = json!(text);
                    if let Some(span) = t.chunks().first().and_then(|c| c.spans().first()) {
                        v["fontSize"] = json!(span.font_size().get() * scale);
                        v["weight"] = json!(span.font().weight());
                        if let Some(fill) = span.fill() {
                            paint(&mut v, fill.paint())
                        }
                    }
                    self.warn("У текста SVG может измениться шрифт или положение базовой линии")
                }
                Node::Image(i) => {
                    use usvg::ImageKind::*;
                    let (kind, bytes) = match i.kind() {
                        PNG(b) => ("png", b),
                        JPEG(b) => ("jpeg", b),
                        GIF(b) => ("gif", b),
                        WEBP(b) => ("webp", b),
                        SVG(_) => {
                            self.warn("Вложенный SVG пропущен");
                            continue;
                        }
                    };
                    v["type"] = json!("image");
                    v["src"] = json!(format!(
                        "data:image/{kind};base64,{}",
                        STANDARD.encode(bytes.as_slice())
                    ));
                }
            }
            if s(&v, "name").is_empty() {
                v["name"] = json!(match ty(&v) {
                    "path" => "Контур",
                    "group" => "Группа",
                    "text" => "Текст",
                    _ => "Изображение",
                })
            }
            out.push(v)
        }
        Ok(out)
    }
}
pub fn decode(svg: &str, name: &str) -> Result<V> {
    let tree = render::parse_svg(svg).context("Не удалось разобрать SVG")?;
    let mut reader = Reader {
        layers: 0,
        issues: BTreeMap::new(),
    };
    let nodes = reader.walk(tree.root(), 0., 0., 0)?;
    ensure!(!nodes.is_empty(), "В SVG не найдено видимых контуров");
    let mut d = blank(name);
    d["children"][0]["children"] = json!([{"name":name,"type":"frame","w":tree.size().width(),"h":tree.size().height(),"fill":"none","clip":true,"children":nodes}]);
    d["importInfo"] = json!({"source":"SVG","layers":reader.layers,"issues":reader.issues});
    validate(&mut d)?;
    Ok(d)
}
