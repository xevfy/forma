use crate::model::*;
use anyhow::{Context, Result, ensure};
use serde_json::{Value as V, json};
use std::collections::{HashMap, HashSet};

fn descendants(node: &V) -> impl Iterator<Item = &V> {
    let mut stack = vec![node];
    std::iter::from_fn(move || {
        let node = stack.pop()?;
        stack.extend(kids(node).iter().rev());
        Some(node)
    })
}
fn master(node: &&V) -> bool {
    ty(node) == "component" && node.get("sourceLayer").is_none()
}
pub fn catalog(doc: &V) -> V {
    json!(
        descendants(doc)
            .filter(master)
            .map(|node| json!({"id":id(node),"name":s(node,"name"),"family":s(node,"variantFamily"),"variant":s(node,"variantName")}))
            .collect::<Vec<_>>()
    )
}

fn unalias(paint: &mut V, colors: &V) {
    if let Some(key) = paint.as_str().and_then(|value| value.strip_prefix('$')) {
        *paint = colors.get(key).cloned().unwrap_or_else(|| json!("#999999"));
    }
}
fn make_portable(
    node: &mut V,
    source: &V,
    source_nodes: &HashMap<String, String>,
    media: &mut serde_json::Map<String, V>,
    media_ids: &mut HashMap<String, String>,
    families: &mut HashMap<String, String>,
) -> Result<()> {
    for field in ["fill", "stroke"] {
        if let Some(value) = node.get_mut(field) {
            unalias(value, &source["colors"]);
        }
    }
    for (field, keys) in [
        ("gradient", &["start", "end"][..]),
        ("shadow", &["color"][..]),
    ] {
        if let Some(paint) = node.get_mut(field) {
            for key in keys {
                if let Some(value) = paint.get_mut(*key) {
                    unalias(value, &source["colors"]);
                }
            }
        }
    }
    if let Some(stops) = node
        .get_mut("gradient")
        .and_then(|gradient| gradient.get_mut("stops"))
        .and_then(V::as_array_mut)
    {
        for stop in stops {
            if let Some(color) = stop.get_mut("color") {
                unalias(color, &source["colors"]);
            }
        }
    }
    if let Some(keys) = node.get_mut("keyframes").and_then(V::as_array_mut) {
        for key in keys {
            for field in ["fill", "stroke"] {
                if let Some(value) = key["values"].get_mut(field) {
                    unalias(value, &source["colors"]);
                }
            }
        }
    }
    if let Some(runs) = node.get_mut("runs").and_then(V::as_array_mut) {
        for run in runs {
            if let Some(value) = run.get_mut("fill") {
                unalias(value, &source["colors"]);
            }
        }
    }
    if let Some(overrides) = node.get_mut("overrides").and_then(V::as_object_mut) {
        *overrides = std::mem::take(overrides)
            .into_iter()
            .filter_map(|(id, mut props)| {
                for field in ["fill", "stroke"] {
                    if let Some(value) = props.get_mut(field) {
                        unalias(value, &source["colors"]);
                    }
                }
                source_nodes.get(&id).map(|local| (local.clone(), props))
            })
            .collect();
    }
    if let Some(asset) = s(node, "src").strip_prefix("asset:") {
        let copied = media_ids.entry(asset.into()).or_insert_with(uid);
        if !media.contains_key(copied) {
            let data = source["images"]
                .get(asset)
                .context("В библиотеке отсутствует изображение")?;
            media.insert(copied.clone(), data.clone());
        }
        node["src"] = json!(format!("asset:{copied}"));
    }
    if let Some(set) = node["variantSet"].as_str() {
        let copied = families.entry(set.into()).or_insert_with(uid);
        node["variantSet"] = json!(copied);
    }
    for field in ["textStyle", "to", "sourceLayer", "master"] {
        if field == "textStyle"
            || node
                .get(field)
                .is_some_and(|v| !source_nodes.contains_key(v.as_str().unwrap_or_default()))
        {
            node.as_object_mut().unwrap().remove(field);
        }
    }
    if let Some(children) = node.get_mut("children").and_then(V::as_array_mut) {
        for child in children {
            make_portable(child, source, source_nodes, media, media_ids, families)?;
        }
    }
    Ok(())
}

pub fn copy(doc: &V, requested: &str) -> Result<V> {
    let masters = descendants(doc)
        .filter(master)
        .map(|node| (id(node), node))
        .collect::<HashMap<_, _>>();
    let chosen = *masters.get(requested).context("Компонент не найден")?;
    let family = s(chosen, "variantSet");
    let mut pending = vec![chosen];
    if !family.is_empty() {
        pending.extend(
            masters
                .values()
                .copied()
                .filter(|node| s(node, "variantSet") == family),
        );
    }
    let mut roots = Vec::new();
    let mut included = HashSet::new();
    while let Some(node) = pending.pop() {
        if !included.insert(id(node)) {
            continue;
        }
        roots.push(node);
        for layer in descendants(node) {
            if ty(layer) == "instance"
                && let Some(master) = masters.get(s(layer, "master"))
            {
                pending.push(master);
            }
        }
    }
    // A component contained in another copied root already has its own ID there.
    let covered = roots
        .iter()
        .flat_map(|node| descendants(node).skip(1).map(id))
        .collect::<HashSet<_>>();
    roots.retain(|node| !covered.contains(id(node)));
    roots.sort_by_key(|node| (s(node, "variantFamily"), s(node, "name"), id(node)));
    let count = roots
        .iter()
        .map(|node| descendants(node).count())
        .sum::<usize>();
    ensure!(
        count <= 25_000,
        "Набор компонентов слишком большой для переноса"
    );
    let mut nodes = roots.into_iter().cloned().collect::<Vec<_>>();
    let mut remapped = HashMap::new();
    for node in &mut nodes {
        node["libraryOrigin"] = json!({"file":id(doc),"id":id(node)});
        fresh(node, &mut remapped);
    }
    let mut media = serde_json::Map::new();
    let mut media_ids = HashMap::new();
    let mut families = HashMap::new();
    for node in &mut nodes {
        make_portable(
            node,
            doc,
            &remapped,
            &mut media,
            &mut media_ids,
            &mut families,
        )?;
        remap(node, &remapped);
    }
    Ok(json!({"masters":nodes,"images":media,"master":remapped.get(requested)}))
}
