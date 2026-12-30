//! Auto Layout. Work in main/cross coordinates so wrapping and sizing are
//! symmetric for rows and columns. Existing frames retain their measured
//! boxes until a layout input changes, including in nested instances.
use crate::model::*;
use serde_json::{Value as V, json};
use std::hash::{DefaultHasher, Hash, Hasher};

pub fn padding(n: &V) -> [f64; 4] {
    let edge = |side, axis| f(n, side, f(n, axis, num(n, "padding"))).clamp(0., 100000.);
    [
        edge("padLeft", "padX"),
        edge("padTop", "padY"),
        edge("padRight", "padX"),
        edge("padBottom", "padY"),
    ]
}
fn size(c: &V, dim: &str, val: f64) -> f64 {
    let (min, max) = if dim == "w" {
        ("minW", "maxW")
    } else {
        ("minH", "maxH")
    };
    let lo = f(c, min, 0.01).clamp(0.01, 100000.);
    val.clamp(lo, f(c, max, 100000.).clamp(lo, 100000.))
}
fn signature(n: &V) -> String {
    let mut hasher = DefaultHasher::new();
    let mut push = |v: &V, fields: &[&str]| {
        for k in fields {
            let item = &v[*k];
            if let Some(x) = item.as_f64() {
                ((x * 10000.).round() as i64).hash(&mut hasher);
            } else {
                item.as_str().hash(&mut hasher);
                item.as_bool().hash(&mut hasher)
            }
        }
    };
    push(
        n,
        &[
            "w",
            "h",
            "layout",
            "padding",
            "padX",
            "padY",
            "padLeft",
            "padTop",
            "padRight",
            "padBottom",
            "gap",
            "lineGap",
            "align",
            "justify",
            "hugW",
            "hugH",
            "minW",
            "maxW",
            "minH",
            "maxH",
            "layoutWrap",
            "alignContent",
            "gridColumns",
            "gridRows",
            "gridColumnGap",
            "gridRowGap",
            "includeStroke",
        ],
    );
    for c in kids(n) {
        push(
            c,
            &[
                "id",
                "w",
                "h",
                "hidden",
                "absolute",
                "fillW",
                "fillH",
                "minW",
                "maxW",
                "minH",
                "maxH",
                "alignSelf",
                "grow",
                "colSpan",
                "rowSpan",
                "gridColumn",
                "gridRow",
            ],
        );
    }
    format!("{:x}", hasher.finish())
}
fn place(c: &mut V, dim: &str, val: f64) {
    let val = size(c, dim, val);
    if (num(c, dim) - val).abs() < 0.00001 {
        return;
    }
    let mut props = json!({});
    props[dim] = json!(val);
    resize(c, &props);
    if ty(c) == "text" {
        c.as_object_mut().unwrap().remove("figText");
    }
    c[dim] = props[dim].clone();
    if dim == "w" && ty(c) == "text" && yes(c, "wrap") {
        crate::render::resize_text(c, &props)
    }
}
fn flow(c: &V) -> bool {
    !yes(c, "hidden") && !yes(c, "absolute")
}
fn offset(align: &str, room: f64) -> f64 {
    match align {
        "center" => room * 0.5,
        "end" => room,
        _ => 0.,
    }
}
fn distribute(children: &mut [V], ids: &[usize], axis: &str, available: f64) {
    let mut remaining = ids.to_owned();
    let mut room = available;
    let weight = |n: &V| f(n, "grow", 1.).max(0.0001);
    // Freeze tracks which hit a min/max and return spare space to their peers.
    while !remaining.is_empty() {
        let sum: f64 = remaining.iter().map(|&i| weight(&children[i])).sum();
        let unit = room / sum;
        let old = remaining.len();
        remaining.retain(|&i| {
            let c = &mut children[i];
            let share = unit * weight(c);
            let actual = size(c, axis, share);
            if (actual - share).abs() > 1e-6 {
                place(c, axis, actual);
                room -= actual;
                false
            } else {
                true
            }
        });
        if old == remaining.len() {
            for i in remaining {
                let c = &mut children[i];
                place(c, axis, unit * weight(c))
            }
            break;
        }
    }
}
fn flex(n: &mut V) {
    let row = n["layout"] == "row";
    let (a, b, u, v, hu, hv, fu, fv) = if row {
        ("x", "y", "w", "h", "hugW", "hugH", "fillW", "fillH")
    } else {
        ("y", "x", "h", "w", "hugH", "hugW", "fillH", "fillW")
    };
    let [l, t, r, d] = padding(n);
    let (p, q, end, bottom) = if row { (l, t, r, d) } else { (t, l, d, r) };
    let hug = yes(n, hu) && !yes(n, fu);
    let cross_hug = yes(n, hv) && !yes(n, fv);
    let gap = num(n, "gap").clamp(-100000., 100000.);
    let mut line_gap = f(n, "lineGap", gap).clamp(-100000., 100000.);
    let wrap = yes(n, "layoutWrap") && !hug;
    let space = num(n, u) - p - end;
    let mut lines: Vec<(Vec<usize>, f64, f64)> = Vec::new();
    for (i, c) in kids(n).iter().enumerate().filter(|(_, c)| flow(c)) {
        let w = if yes(c, fu) && !hug {
            size(c, u, 0.)
        } else {
            size(c, u, num(c, u))
        };
        if lines
            .last()
            .is_none_or(|(_, length, _)| wrap && *length + gap + w > space + 0.001)
        {
            lines.push((vec![], 0., 0.))
        }
        let (ids, length, height) = lines.last_mut().unwrap();
        if !ids.is_empty() {
            *length += gap
        }
        ids.push(i);
        *length += w;
        *height = height.max(size(c, v, num(c, v)));
    }
    if lines.is_empty() {
        return;
    }
    let longest = lines.iter().map(|line| line.1).fold(0., f64::max);
    let total = lines.iter().map(|line| line.2).sum::<f64>() + line_gap * (lines.len() - 1) as f64;
    if hug {
        place(n, u, p + end + longest)
    }
    if cross_hug {
        place(n, v, q + bottom + total)
    }
    let main = num(n, u) - p - end;
    let cross = num(n, v) - q - bottom;
    let align = s(n, "align").to_owned();
    let justify = s(n, "justify").to_owned();
    let content = s(n, "alignContent");
    let mut top = q;
    if wrap {
        top += offset(content, cross - total);
        if content == "between" && lines.len() > 1 {
            line_gap += (cross - total) / (lines.len() - 1) as f64
        }
    }
    let ch = list(n).unwrap();
    for (ids, _, height) in lines {
        let height = if wrap { height } else { cross };
        let flex: Vec<_> = ids
            .iter()
            .copied()
            .filter(|&i| yes(&ch[i], fu) && !hug)
            .collect();
        let separators = (ids.len() - 1) as f64;
        let mut available = main - separators * gap;
        for &i in &ids {
            let c = &mut ch[i];
            if !yes(c, fu) || hug {
                place(c, u, num(c, u));
                available -= num(c, u)
            }
        }
        distribute(ch, &flex, u, available);
        let room = available - flex.iter().map(|&i| num(&ch[i], u)).sum::<f64>();
        let mut pos = p + offset(&justify, room);
        let delta = if justify == "between" && separators > 0. {
            gap + room / separators
        } else {
            gap
        };
        let baseline = |c: &V| {
            if ty(c) == "text" {
                f(c, "fontSize", 16.) * 0.84
            } else {
                num(c, v)
            }
        };
        let base = ids.iter().map(|&i| baseline(&ch[i])).fold(0., f64::max);
        for i in ids {
            let c = &mut ch[i];
            let mode = if s(c, "alignSelf").is_empty() {
                align.as_str()
            } else {
                s(c, "alignSelf")
            }
            .to_owned();
            let stretch = yes(c, fv) || mode == "stretch";
            place(c, v, if stretch { height } else { num(c, v) });
            c[a] = json!(pos);
            c[b] = json!(
                top + if row && mode == "baseline" {
                    base - baseline(c)
                } else {
                    offset(&mode, height - num(c, v))
                }
            );
            pos += num(c, u) + delta;
        }
        top += height + line_gap;
    }
}
fn grid(n: &mut V) {
    let [l, t, r, b] = padding(n);
    let cols = num(n, "gridColumns").clamp(1., 1024.) as usize;
    let mut rows = num(n, "gridRows").clamp(1., 50000.) as usize;
    let xgap = f(n, "gridColumnGap", num(n, "gap"));
    let ygap = f(n, "gridRowGap", num(n, "gap"));
    let mut next = 0;
    let mut items = vec![];
    for (i, c) in kids(n).iter().enumerate().filter(|(_, c)| flow(c)) {
        let cs = f(c, "colSpan", 1.).clamp(1., cols as f64) as usize;
        let rs = f(c, "rowSpan", 1.).clamp(1., 1024.) as usize;
        if next % cols + cs > cols {
            next += cols - next % cols
        }
        let col = c["gridColumn"]
            .as_u64()
            .map_or(next % cols, |x| x as usize)
            .min(cols - cs);
        let row = c["gridRow"]
            .as_u64()
            .map_or(next / cols, |y| y.min(50000) as usize);
        rows = rows.max(row + rs);
        next = row * cols + col + cs;
        items.push((i, col, row, cs, rs))
    }
    let w = (num(n, "w") - l - r - xgap * (cols - 1) as f64) / cols as f64;
    let h = (num(n, "h") - t - b - ygap * (rows - 1) as f64) / rows as f64;
    let ch = list(n).unwrap();
    for (i, col, row, cs, rs) in items {
        let c = &mut ch[i];
        c["x"] = json!(l + col as f64 * (w + xgap));
        c["y"] = json!(t + row as f64 * (h + ygap));
        if yes(c, "fillW") {
            place(c, "w", (w + xgap) * cs as f64 - xgap)
        }
        if yes(c, "fillH") {
            place(c, "h", (h + ygap) * rs as f64 - ygap)
        }
    }
}
fn pass(n: &mut V) -> bool {
    if kids(n).is_empty() {
        return false;
    }
    let mut changed = false;
    for c in list(n).unwrap() {
        changed |= pass(c)
    }
    if !matches!(s(n, "layout"), "row" | "column" | "grid") {
        return changed;
    }
    let before = signature(n);
    if n["figLayout"] == true {
        n["figLayout"] = json!(before);
        return changed;
    }
    if n["figLayout"] == before {
        return changed;
    }
    if n.get("figLayout").is_some() {
        n.as_object_mut().unwrap().remove("figLayout");
    }
    if n["layout"] == "grid" {
        grid(n)
    } else {
        flex(n)
    }
    changed || before != signature(n)
}
pub fn arrange(doc: &mut V) {
    for _ in 0..48 {
        if !pass(doc) {
            break;
        }
    }
}
