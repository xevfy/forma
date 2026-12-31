use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value as V, json};
use std::collections::{HashMap, HashSet};
pub fn uid() -> String {
    format!("n{}", &uuid::Uuid::new_v4().simple().to_string()[..14])
}
pub fn s<'a>(n: &'a V, k: &str) -> &'a str {
    n[k].as_str().unwrap_or("")
}
pub fn f(n: &V, k: &str, d: f64) -> f64 {
    n[k].as_f64().unwrap_or(d)
}
pub fn num(n: &V, k: &str) -> f64 {
    f(n, k, 0.)
}
pub fn yes(n: &V, k: &str) -> bool {
    n[k] == true
}
pub fn id(n: &V) -> &str {
    s(n, "id")
}
pub fn ty(n: &V) -> &str {
    s(n, "type")
}
pub fn kids(n: &V) -> &[V] {
    n["children"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
}
pub fn list(n: &mut V) -> Result<&mut Vec<V>> {
    n["children"]
        .as_array_mut()
        .context("У слоя нет дочерних элементов")
}
pub fn named<'a>(node: &'a V, key: &str) -> Option<&'a V> {
    if id(node) == key {
        return Some(node);
    }
    kids(node).iter().find_map(|c| named(c, key))
}
pub fn locate<'a>(n: &'a mut V, key: &str) -> Option<&'a mut V> {
    if id(n) == key {
        return Some(n);
    }
    n.get_mut("children")?
        .as_array_mut()?
        .iter_mut()
        .find_map(|c| locate(c, key))
}
pub fn target<'a>(n: &'a mut V, key: &str) -> Result<&'a mut V> {
    locate(n, key).with_context(|| format!("Слой не найден • {key}"))
}
fn parent<'a>(node: &'a mut V, key: &str) -> Option<&'a mut V> {
    if kids(node).iter().any(|c| id(c) == key) {
        return Some(node);
    }
    node.get_mut("children")?
        .as_array_mut()?
        .iter_mut()
        .find_map(|c| parent(c, key))
}
pub fn blank(name: &str) -> V {
    json!({"id":uid(),"type":"document","name":name,"colors":{},"children":[{"id":uid(),"type":"page","name":"Страница 1","children":[]}]})
}
pub fn bounds(set: &[V]) -> [f64; 4] {
    if set.is_empty() {
        return [0., 0., 1., 1.];
    }
    let (mut x, mut y, mut r, mut b) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for v in set {
        let (w, h) = (num(v, "w"), num(v, "h"));
        let (a, t) = (num(v, "x") + w / 2., num(v, "y") + h / 2.);
        let (sn, cs) = num(v, "rotation").to_radians().sin_cos();
        let (dx, dy) = (
            (w * cs).abs() / 2. + (h * sn).abs() / 2.,
            (w * sn).abs() / 2. + (h * cs).abs() / 2.,
        );
        x = x.min(a - dx);
        y = y.min(t - dy);
        r = r.max(a + dx);
        b = b.max(t + dy)
    }
    [x, y, (r - x).max(0.1), (b - y).max(0.1)]
}
pub fn check_size(doc: &V) -> Result<()> {
    let core = V::Object(
        doc.as_object()
            .context("Ожидался проект")?
            .iter()
            .filter(|(k, _)| *k != "images")
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect(),
    );
    ensure!(
        serde_json::to_vec(&core)?.len() <= 64_000_000,
        "Слои проекта превышают 64 МБ. Выберите отдельную страницу."
    );
    Ok(())
}
fn embedded(value: &str) -> bool {
    ["png", "jpeg", "webp", "gif", "svg+xml"]
        .iter()
        .any(|a| value.starts_with(&format!("data:image/{a};base64,")))
}
fn resources(doc: &V) -> Result<HashSet<String>> {
    let mut keys = HashSet::new();
    if let Some(images) = doc.get("images") {
        let mut size = 0usize;
        for (key, value) in images.as_object().context("Ожидался список изображений")?
        {
            let src = value.as_str().context("Неверное изображение")?;
            ensure!(
                !key.is_empty()
                    && key.len() <= 100
                    && key
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
                    && embedded(src),
                "Неверные данные изображения"
            );
            size += src.len();
            ensure!(
                size <= 130 * 1024 * 1024,
                "Уникальные изображения превышают 96 МБ. Импортируйте одну страницу."
            );
            keys.insert(key.clone());
        }
    }
    Ok(keys)
}
fn prepare(
    v: &mut V,
    depth: usize,
    seen: &mut HashSet<String>,
    images: &HashSet<String>,
) -> Result<()> {
    ensure!(
        depth <= 48 && seen.len() < 50000,
        "Лимит вложенности или числа слоёв"
    );
    ensure!(v.is_object(), "Ожидался объект");
    if id(v).is_empty() {
        v["id"] = json!(uid())
    }
    ensure!(
        id(v).len() <= 100
            && id(v)
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
            && seen.insert(id(v).into()),
        "Повтор или недопустимый ID • {}",
        id(v)
    );
    let t = ty(v).to_owned();
    crate::animation::validate(v)?;
    ensure!(
        match depth {
            0 => t == "document",
            1 => t == "page",
            _ => matches!(
                t.as_str(),
                "frame"
                    | "rect"
                    | "ellipse"
                    | "line"
                    | "arrow"
                    | "star"
                    | "polygon"
                    | "path"
                    | "text"
                    | "image"
                    | "group"
                    | "component"
                    | "instance"
            ),
        },
        "Неизвестный тип или неверная вложенность • {t}"
    );
    if s(v, "name").is_empty() {
        v["name"] = json!(t)
    }
    if depth == 1
        && let Some(notes) = v.get("comments")
    {
        for c in notes.as_array().context("Неверный формат комментариев")?
        {
            ensure!(
                c["x"].is_number() && c["y"].is_number() && c["text"].is_string(),
                "Неверный комментарий"
            );
        }
    }
    if depth > 1 {
        for k in [
            "name",
            "fill",
            "font",
            "stroke",
            "text",
            "master",
            "d",
            "to",
            "variantSet",
            "variantFamily",
            "variantName",
            "textStyle",
        ] {
            ensure!(
                v[k].is_null() || v[k].is_string(),
                "Значение {k} должно быть строкой"
            );
        }
        for k in [
            "opacity",
            "radius",
            "backgroundBlur",
            "rotation",
            "spacing",
            "fontSize",
            "lineHeight",
            "basew",
            "baseh",
            "grid",
            "strokeWidth",
        ] {
            ensure!(
                v[k].is_null() || v[k].is_number(),
                "Значение {k} должно быть числом"
            );
        }
        for k in ["gradient", "shadow"] {
            ensure!(v[k].is_null() || v[k].is_object(), "Неверный формат {k}")
        }
        if let Some(g) = v.get("gradient").and_then(V::as_object) {
            for k in ["end", "start"] {
                ensure!(g.get(k).is_none_or(V::is_string), "Неверный цвет")
            }
            if let Some(stops) = g.get("stops") {
                for stop in stops.as_array().context("Неверный градиент")? {
                    ensure!(
                        stop["color"].is_string() && stop["at"].is_number(),
                        "Неверная точка градиента"
                    )
                }
            }
        }
        if let Some(sh) = v.get("shadow") {
            ensure!(
                sh["color"].is_null() || sh["color"].is_string(),
                "Неверная тень"
            )
        }

        for (k, d) in [
            ("x", 0.),
            ("y", 0.),
            ("w", 100.),
            (
                "h",
                if t == "text" {
                    f(v, "fontSize", 16.) * 1.3
                } else {
                    100.
                },
            ),
        ] {
            let val = f(v, k, d);
            ensure!(val.abs() <= 1e7, "Недопустимый размер");
            v[k] = json!(if k == "w" || k == "h" {
                val.clamp(0.01, 100000.)
            } else {
                val
            });
        }
        if v["fill"].is_null() {
            v["fill"] = json!(match t.as_str() {
                "group" | "component" | "instance" | "image" | "line" | "arrow" | "path" => "none",
                "frame" => "#FFFFFF",
                "text" => "#171A23",
                _ => "#CDD4E1",
            })
        }
        if matches!(t.as_str(), "line" | "arrow") && v["stroke"].is_null() {
            v["stroke"] = json!("#1D2433");
            v["strokeWidth"] = json!(2)
        }
        if t == "path" {
            for k in ["w", "h"] {
                let k2 = format!("base{k}");
                if v[&k2].is_null() {
                    v[&k2] = v[k].clone()
                }
            }
        }
        if t == "image" {
            ensure!(
                embedded(s(v, "src"))
                    || s(v, "src")
                        .strip_prefix("asset:")
                        .is_some_and(|key| images.contains(key)),
                "Допустимы встроенные изображения PNG, JPG, WebP, GIF и SVG"
            )
        }
        for (k, val) in v.as_object().unwrap() {
            if let Some(q) = val.as_f64() {
                ensure!(q.abs() <= 1e7, "Слишком большое значение {k}")
            }
        }
    }
    if depth < 2
        || matches!(t.as_str(), "frame" | "component" | "group")
        || (t == "instance" && yes(v, "linked"))
    {
        if v["children"].is_null() {
            v["children"] = json!([])
        }
        for c in list(v)? {
            prepare(c, depth + 1, seen, images)?
        }
    } else {
        ensure!(
            kids(v).is_empty(),
            "Дочерние элементы возможны только внутри контейнера"
        );
        v.as_object_mut().unwrap().remove("children");
    }
    Ok(())
}
pub fn validate(d: &mut V) -> Result<()> {
    ensure!(!kids(d).is_empty(), "Нужна хотя бы одна страница");
    prepare(d, 0, &mut HashSet::new(), &resources(d)?)?;
    if !d["colors"].is_object() {
        d["colors"] = json!({})
    }
    ensure!(
        d["colors"].as_object().unwrap().values().all(V::is_string),
        "Цвета должны быть строками"
    );
    crate::layout::arrange(d);
    Ok(())
}
fn scale_children(n: &mut V, sx: f64, sy: f64) {
    if let Some(ch) = n.get_mut("children").and_then(V::as_array_mut) {
        for c in ch {
            for (field, scale) in [
                ("x", sx),
                ("w", sx),
                ("y", sy),
                ("h", sy),
                ("fontSize", sy),
                ("lineHeight", sy),
                ("radius", sx.min(sy)),
                ("padX", sx),
                ("padY", sy),
                ("padTop", sy),
                ("padLeft", sx),
                ("padRight", sx),
                ("padBottom", sy),
            ] {
                if c[field].is_number() {
                    c[field] = json!(num(c, field) * scale)
                }
            }
            scale_children(c, sx, sy)
        }
    }
}
pub fn resize(n: &mut V, props: &V) {
    if props.get("w").is_none() && props.get("h").is_none() {
        return;
    }
    if ty(n) == "group" && !matches!(s(n, "layout"), "row" | "column") {
        let sx = f(props, "w", num(n, "w")) / num(n, "w").max(0.01);
        let sy = f(props, "h", num(n, "h")) / num(n, "h").max(0.01);
        scale_children(n, sx, sy);
        return;
    }
    let auto = matches!(s(n, "layout"), "row" | "column" | "grid");
    for (dim, pos, pin) in [("w", "x", "pinX"), ("h", "y", "pinY")] {
        let old = num(n, dim);
        let new = f(props, dim, old);
        if old <= 0. || old == new {
            continue;
        }
        let delta = new - old;
        if let Ok(ch) = list(n) {
            for c in ch {
                if auto && !yes(c, "absolute") {
                    continue;
                }
                match s(c, pin) {
                    "end" => c[pos] = json!(num(c, pos) + delta),
                    "center" => c[pos] = json!(num(c, pos) + delta / 2.),
                    "stretch" => {
                        let mut p = json!({});
                        p[dim] = json!((num(c, dim) + delta).max(1.));
                        resize(c, &p);
                        c[dim] = p[dim].clone()
                    }
                    "scale" => {
                        c[pos] = json!(num(c, pos) * new / old);
                        c[dim] = json!(num(c, dim) * new / old)
                    }
                    _ => {}
                }
            }
        }
    }
}
pub fn merge(n: &mut V, props: &V) -> Result<()> {
    resize(n, props);
    if ty(n) == "text"
        && n.get("textStyle").is_some()
        && props.get("textStyle").is_none()
        && crate::text_styles::FIELDS
            .iter()
            .any(|field| props.get(*field).is_some_and(|value| value != &n[*field]))
    {
        n.as_object_mut().unwrap().remove("textStyle");
    }
    if ty(n) == "text"
        && [
            "text",
            "font",
            "fontSize",
            "lineHeight",
            "weight",
            "italic",
            "spacing",
            "textAlign",
            "textVertical",
            "wrap",
            "underline",
            "w",
            "h",
        ]
        .iter()
        .any(|k| props.get(k).is_some_and(|v| *v != n[*k]))
    {
        n.as_object_mut().unwrap().remove("figText");
    }
    if props.get("radius").is_some() {
        n.as_object_mut().unwrap().remove("radii");
    }
    for (k, v) in props.as_object().context("Нужны props")? {
        ensure!(
            !matches!(k.as_str(), "children" | "id" | "__proto__"),
            "Структуру меняют отдельные операции"
        );
        if v.is_null() {
            n.as_object_mut().unwrap().remove(k);
        } else {
            n[k] = v.clone()
        }
    }
    if ty(n) == "text"
        && [
            "text",
            "font",
            "fontSize",
            "lineHeight",
            "weight",
            "spacing",
            "textResize",
        ]
        .iter()
        .any(|k| props.get(k).is_some())
    {
        crate::render::resize_text(n, props)
    }
    Ok(())
}
pub fn fresh(n: &mut V, map: &mut HashMap<String, String>) {
    let key = uid();
    if n.get("figLayout").is_some() {
        n["figLayout"] = json!(true)
    }
    map.insert(id(n).into(), key.clone());
    n["id"] = json!(key);
    if let Some(ch) = n.get_mut("children").and_then(V::as_array_mut) {
        for c in ch {
            fresh(c, map)
        }
    }
}
pub fn remap(n: &mut V, map: &HashMap<String, String>) {
    for k in ["to", "master", "sourceLayer"] {
        if let Some(new) = map.get(s(n, k)) {
            n[k] = json!(new)
        }
    }
    if let Some(ch) = n.get_mut("children").and_then(V::as_array_mut) {
        for c in ch {
            remap(c, map)
        }
    }
}
fn pluck(d: &mut V, key: &str) -> Result<(V, String, usize)> {
    let p = parent(d, key).context("Узел не найден")?;
    let i = kids(p).iter().position(|v| id(v) == key).unwrap();
    Ok((list(p)?.remove(i), id(p).to_owned(), i))
}
fn insert(d: &mut V, dest: &str, n: V, index: Option<u64>) -> Result<()> {
    let p = target(d, dest)?;
    if p["children"].is_null() && matches!(ty(p), "group" | "frame" | "component" | "page") {
        p["children"] = json!([])
    }
    let l = list(p)?;
    let i = index.map(|i| i as usize).unwrap_or(l.len()).min(l.len());
    l.insert(i, n);
    Ok(())
}
pub fn edit(d: &mut V, page: &str, ops: &V) -> Result<Vec<String>> {
    let mut created = Vec::new();
    let changes = ops.as_array().context("Нужен массив операций")?;
    ensure!(
        (1..=5000).contains(&changes.len()),
        "Нужно от 1 до 5000 операций"
    );
    let structure = changes.iter().any(|o| {
        matches!(
            s(o, "op"),
            "add" | "duplicate" | "move" | "paste" | "remove" | "group" | "ungroup" | "boolean"
        ) || (o["op"] == "update" && o["props"]["master"].is_string())
    });
    let before = structure.then(|| crate::components::snapshot(d));
    for o in changes {
        let key = id(o);
        let dest = o["parent"].as_str().unwrap_or(page);
        let index = o["index"].as_u64();
        match s(o, "op") {
            "update" => {
                ensure!(
                    key != id(d) || o["props"].get("images").is_none(),
                    "Замените изображение у выбранного слоя"
                );
                crate::components::update(d, key, &o["props"])?;
            }
            "reset_instance" => crate::components::reset(d, key)?,
            "text_style" => crate::text_styles::edit(d, o)?,
            "variants" => crate::components::variants(
                d,
                o["ids"].as_array().context("Нужны компоненты")?,
                s(o, "name"),
            )?,
            "add" | "paste" | "page" => {
                let mut n = if o["op"] == "page" {
                    json!({"type":"page","id":key,"name":s(o,"name"),"children":[]})
                } else {
                    o["node"].clone()
                };
                ensure!(n.is_object(), "Нужен node");
                if o["op"] == "paste" {
                    let mut map = HashMap::new();
                    fresh(&mut n, &mut map);
                    remap(&mut n, &map)
                }
                if id(&n).is_empty() {
                    n["id"] = json!(uid())
                }
                if ty(&n) == "instance" && yes(&n, "linked") && !n["children"].is_array() {
                    crate::components::create(d, &mut n)?;
                }
                created.push(id(&n).into());
                let root = id(d).to_owned();
                insert(d, if o["op"] == "page" { &root } else { dest }, n, index)?;
            }
            "duplicate" => {
                let p = parent(d, key).context("Нет родителя")?;
                let mut n = named(p, key).unwrap().clone();
                let mut map = HashMap::new();
                fresh(&mut n, &mut map);
                remap(&mut n, &map);
                n["x"] = json!(num(&n, "x") + f(o, "dx", 20.));
                n["y"] = json!(num(&n, "y") + f(o, "dy", 20.));
                created.push(id(&n).into());
                list(p)?.push(n);
            }
            "remove" => {
                pluck(d, key)?;
            }
            "move" => {
                let (mut v, p, _) = pluck(d, key)?;
                if o["props"].is_object() {
                    merge(&mut v, &o["props"])?
                }
                insert(d, o["parent"].as_str().unwrap_or(&p), v, index)?
            }
            "ungroup" => {
                let (n, p, i) = pluck(d, key)?;
                ensure!(
                    matches!(ty(&n), "frame" | "group" | "component"),
                    "Это не группа"
                );
                for (j, c) in kids(&n).iter().enumerate() {
                    let mut v = c.clone();
                    for k in ["x", "y"] {
                        v[k] = json!(num(c, k) + num(&n, k))
                    }
                    created.push(id(c).into());
                    insert(d, &p, v, Some((i + j) as u64))?
                }
            }
            "group" | "boolean" => {
                let ids = o["ids"].as_array().context("Нужны ids")?;
                let first = ids.first().and_then(V::as_str).context("Выберите слои")?;
                let p = parent(d, first).context("Нет родителя")?;
                let set: Vec<_> = kids(p)
                    .iter()
                    .filter(|c| ids.contains(&c["id"]))
                    .cloned()
                    .collect();
                ensure!(set.len() == ids.len(), "Выберите слои одного уровня");
                let ix = kids(p).iter().position(|c| id(c) == id(&set[0])).unwrap();
                let mut n = if o["op"] == "boolean" {
                    crate::geometry::combine(&set, s(o, "mode"))?
                } else {
                    let [x, y, w, h] = bounds(&set);
                    let mut v = json!({"name":"Группа","type":"group","fill":"none","x":x,"y":y,"w":w,"h":h,"children":set});
                    for c in list(&mut v)? {
                        c["x"] = json!(num(c, "x") - x);
                        c["y"] = json!(num(c, "y") - y)
                    }
                    v
                };
                n["id"] = json!(if key.is_empty() {
                    uid()
                } else {
                    key.to_string()
                });
                if o["props"].is_object() {
                    merge(&mut n, &o["props"])?
                }
                created.push(id(&n).into());
                let ch = list(p)?;
                ch.retain(|c| !ids.contains(&c["id"]));
                ch.insert(ix, n);
            }
            "detach" => {
                if yes(target(d, key)?, "linked") {
                    crate::components::detach(target(d, key)?);
                    continue;
                }
                let ins = named(d, key).context("Нет экземпляра")?;
                let mut n = materialize(d, ins).context("Компонент не найден")?;
                let mut map = HashMap::new();
                fresh(&mut n, &mut map);
                remap(&mut n, &map);
                n["type"] = json!("frame");
                n["id"] = json!(key);
                for k in ["x", "y", "w", "h", "name"] {
                    n[k] = ins[k].clone()
                }
                *target(d, key)? = n;
            }
            "images" => {
                if d.get("images").is_none() {
                    d["images"] = json!({})
                }
                for (key, src) in o["values"]
                    .as_object()
                    .context("Ожидались данные изображений")?
                {
                    ensure!(
                        d["images"].get(key).is_none_or(|old| old == src),
                        "Идентификатор изображения уже используется"
                    );
                    d["images"][key] = src.clone();
                }
            }
            "color" => {
                ensure!(!s(o, "name").is_empty(), "Нужно имя цвета");
                if o["value"].is_null() {
                    d["colors"]
                        .as_object_mut()
                        .context("Нет палитры")?
                        .remove(s(o, "name"));
                } else {
                    d["colors"][s(o, "name")] = o["value"].clone()
                }
            }
            _ => bail!("Неизвестная операция • {}", s(o, "op")),
        }
    }
    if let Some(shape) = before {
        prepare(d, 0, &mut HashSet::new(), &resources(d)?)?;
        crate::components::reconcile(d, shape)?;
    }
    validate(d)?;
    Ok(created)
}

/// Make an isolated copy for rendering and detaching. Only appearance and text
/// can be overridden. Structural links remain under control of the master.
pub fn materialize(doc: &V, instance: &V) -> Option<V> {
    let mut master = named(doc, s(instance, "master"))
        .filter(|m| ty(m) == "component")?
        .clone();
    if let Some(overrides) = instance["overrides"].as_object() {
        for (key, props) in overrides {
            if let Some(node) = locate(&mut master, key) {
                for k in ["text", "fill", "stroke"] {
                    if props[k].is_string() {
                        node[k] = props[k].clone()
                    }
                }
                for k in ["opacity", "fontSize", "weight"] {
                    if props[k].is_number() {
                        node[k] = props[k].clone()
                    }
                }
                if props["hidden"].is_boolean() {
                    node["hidden"] = props["hidden"].clone()
                }
            }
        }
    }
    let sx = num(instance, "w") / num(&master, "w").max(0.01);
    let sy = num(instance, "h") / num(&master, "h").max(0.01);
    scale_children(&mut master, sx, sy);
    master["w"] = instance["w"].clone();
    master["h"] = instance["h"].clone();
    Some(master)
}
