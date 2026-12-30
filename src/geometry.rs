use crate::model::*;
use anyhow::{Context, Result, bail, ensure};
use geo::{BooleanOps, BoundingRect, Coord, LineString, MultiPolygon, Polygon};
use serde_json::{Value as V, json};
use std::fmt::Write;
use svgtypes::{SimplePathSegment::*, SimplifyingPathParser};

pub fn path(n: &V) -> String {
    let (w, h) = (num(n, "w"), num(n, "h"));
    match ty(n) {
        "star" | "polygon" => {
            let star = ty(n) == "star";
            let count = f(n, "points", if star { 5. } else { 3. }).clamp(3., 100.) as usize
                * if star { 2 } else { 1 };
            let mut d = String::new();
            for i in 0..count {
                let a = std::f64::consts::TAU * i as f64 / count as f64;
                let r = if star && i % 2 == 1 {
                    f(n, "inner", 0.47)
                } else {
                    1.
                };
                write!(
                    d,
                    "{}{} {} ",
                    if i == 0 { "M" } else { "L" },
                    w * (1. + a.sin() * r) / 2.,
                    h * (1. - a.cos() * r) / 2.
                )
                .unwrap();
            }
            d + "Z"
        }
        "ellipse" => format!(
            "M0 {0} A{1} {0} 0 1 1 {w} {0} A{1} {0} 0 1 1 0 {0}Z",
            h / 2.,
            w / 2.
        ),
        "rect" => {
            let r = num(n, "radius").clamp(0., w.min(h) / 2.);
            if r == 0. {
                format!("M0 0 H{w} V{h} H0Z")
            } else {
                let (x, y) = (w - r, h - r);
                format!(
                    "M{r} 0H{x}Q{w} 0 {w} {r}V{y}Q{w} {h} {x} {h}H{r}Q0 {h} 0 {y}V{r}Q0 0 {r} 0Z"
                )
            }
        }
        "line" | "arrow" => {
            let (a, b) = if yes(n, "flipX") { (w, 0.) } else { (0., w) };
            let (c, e) = if yes(n, "flipY") { (h, 0.) } else { (0., h) };
            let mut d = format!("M{a} {c}L{b} {e}");
            if ty(n) == "arrow" {
                let t = (e - c).atan2(b - a);
                for i in [-0.5, 0.5] {
                    write!(
                        d,
                        "M{b} {e}L{} {}",
                        b - 12. * (t + i).cos(),
                        e - 12. * (t + i).sin()
                    )
                    .unwrap()
                }
            }
            d
        }
        _ => s(n, "d").to_owned(),
    }
}
pub fn scale(n: &V) -> (f64, f64) {
    if ty(n) != "path" {
        return (1., 1.);
    }
    let (w, h) = (num(n, "w"), num(n, "h"));
    (
        w / f(n, "basew", w).max(0.001),
        h / f(n, "baseh", h).max(0.001),
    )
}
fn outline(n: &V) -> Result<MultiPolygon<f64>> {
    ensure!(
        matches!(ty(n), "rect" | "star" | "polygon" | "path" | "ellipse"),
        "Нужны замкнутые фигуры"
    );
    let (sx, sy) = scale(n);
    let (si, co) = num(n, "rotation").to_radians().sin_cos();
    let (cx, cy) = (num(n, "w") / 2., num(n, "h") / 2.);
    let point = |x: f64, y: f64| -> Coord {
        let (x, y) = (x * sx - cx, y * sy - cy);
        Coord {
            x: num(n, "x") + cx + x * co - y * si,
            y: num(n, "y") + cy + x * si + y * co,
        }
    };
    let (mut a, mut b) = (0., 0.);
    let mut polys = MultiPolygon(vec![]);
    let mut ring = vec![];
    let mut finish = |r: &mut Vec<Coord>| {
        if r.len() >= 3 {
            let poly = Polygon::new(LineString::new(std::mem::take(r)), vec![]);
            polys = polys.xor(&poly)
        } else {
            r.clear()
        }
    };
    for seg in SimplifyingPathParser::from(path(n).as_str()) {
        match seg? {
            MoveTo { x, y } => {
                finish(&mut ring);
                ring.push(point(x, y));
                (a, b) = (x, y)
            }
            LineTo { x, y } => {
                ring.push(point(x, y));
                (a, b) = (x, y)
            }
            CurveTo {
                x1,
                y1,
                x2,
                y2,
                x,
                y,
            } => {
                for i in 1..=24 {
                    let t = i as f64 / 24.;
                    let u = 1. - t;
                    let k = |p, q, r, z| {
                        u * u * u * p + 3. * u * u * t * q + 3. * u * t * t * r + t * t * t * z
                    };
                    ring.push(point(k(a, x1, x2, x), k(b, y1, y2, y)));
                }
                (a, b) = (x, y)
            }
            Quadratic { x1, y1, x, y } => {
                for i in 1..=16 {
                    let t = i as f64 / 16.;
                    let u = 1. - t;
                    ring.push(point(
                        u * u * a + 2. * u * t * x1 + t * t * x,
                        u * u * b + 2. * u * t * y1 + t * t * y,
                    ));
                }
                (a, b) = (x, y)
            }
            ClosePath => finish(&mut ring),
        }
    }
    finish(&mut ring);
    Ok(polys)
}
pub fn combine(set: &[V], mode: &str) -> Result<V> {
    ensure!(set.len() >= 2, "Нужны хотя бы две фигуры");
    let mut shape = outline(&set[0])?;
    for n in &set[1..] {
        let rhs = outline(n)?;
        shape = match mode {
            "union" => shape.union(&rhs),
            "subtract" => shape.difference(&rhs),
            "intersect" => shape.intersection(&rhs),
            "xor" => shape.xor(&rhs),
            _ => bail!("Недопустимый режим"),
        };
    }
    let b = shape.bounding_rect().context("Пустой результат")?;
    let (x, y) = (b.min().x, b.min().y);
    let mut d = String::new();
    for poly in shape.0 {
        for line in std::iter::once(poly.exterior()).chain(poly.interiors()) {
            for (i, p) in line.0.iter().enumerate() {
                write!(
                    d,
                    "{}{:.3} {:.3}",
                    if i == 0 { "M" } else { "L" },
                    p.x - x,
                    p.y - y
                )?
            }
            d.push('Z')
        }
    }
    Ok(
        json!({"type":"path","x":x,"y":y,"w":b.width(),"h":b.height(),"d":d,"name":"Контур","fill":set[0]["fill"],"stroke":set[0]["stroke"],"strokeWidth":set[0]["strokeWidth"]}),
    )
}
pub fn points(n: &V) -> Result<V> {
    let mut data = Vec::new();
    for seg in SimplifyingPathParser::from(s(n, "d")) {
        data.push(match seg? {
            MoveTo { x, y } => json!(["M", x, y]),
            LineTo { x, y } => json!(["L", x, y]),
            CurveTo {
                x1,
                y1,
                x2,
                y2,
                x,
                y,
            } => json!(["C", x1, y1, x2, y2, x, y]),
            Quadratic { x1, y1, x, y } => json!(["Q", x1, y1, x, y]),
            ClosePath => json!(["Z"]),
        })
    }
    Ok(V::Array(data))
}
