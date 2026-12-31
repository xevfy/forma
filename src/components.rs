//! Linked instances expose real, selectable layers. Each inherited layer points
//! at its immediate source. Explicit local changes shadow only the changed fields.
use crate::model::*;
use anyhow::{Context, Result, ensure};
use serde_json::{Value as V, json};
use std::collections::{HashMap, HashSet};

fn mark(n: &mut V, k: &str) {
    if !n["localFields"].is_object() {
        n["localFields"] = json!({})
    }
    n["localFields"][k] = json!(true)
}
fn take(n: &mut V, k: &str) -> V {
    n.as_object_mut()
        .and_then(|o| o.remove(k))
        .unwrap_or_default()
}
fn inherit(n: &mut V) {
    n["sourceLayer"] = n["id"].clone();
    n["id"] = json!(uid());
    take(n, "localFields");
    if n.get("figLayout").is_some() {
        n["figLayout"] = json!(true)
    }
    if let Ok(ch) = list(n) {
        for c in ch {
            inherit(c)
        }
    }
}
fn bind(n: &mut V, master: &V) {
    let identity = [
        "id",
        "type",
        "name",
        "master",
        "x",
        "y",
        "w",
        "h",
        "rotation",
        "locked",
        "hidden",
        "absolute",
        "pinX",
        "pinY",
        "fillW",
        "fillH",
        "grow",
        "alignSelf",
        "figId",
        "to",
        "swapProp",
        "visibleProp",
        "textProp",
        "slotProp",
    ];
    let mut resolved = master.clone();
    inherit(&mut resolved);
    resolved["type"] = json!("instance");
    resolved["linked"] = json!(true);
    for field in ["variantSet", "variantFamily", "variantName"] {
        take(&mut resolved, field);
    }
    for (k, value) in n.as_object().unwrap() {
        if identity.contains(&k.as_str()) {
            resolved[k] = value.clone();
        }
    }
    resolved["master"] = master["id"].clone();
    resolved["w"] = master["w"].clone();
    resolved["h"] = master["h"].clone();
    for k in [
        "hidden",
        "locked",
        "absolute",
        "fillW",
        "fillH",
        "grow",
        "alignSelf",
        "pinX",
        "pinY",
        "rotation",
    ] {
        if n.get(k).is_none() {
            take(&mut resolved, k);
        }
    }
    *n = resolved
}
fn count(n: &V) -> usize {
    1 + kids(n).iter().map(count).sum::<usize>()
}
fn propagate(n: &mut V, changes: &HashMap<String, V>, next: &mut HashMap<String, V>) -> Result<()> {
    if let Some(delta) = changes.get(s(n, "sourceLayer")) {
        let mut props = json!({});
        for (k, v) in delta.as_object().unwrap() {
            if (n["localFields"]["master"] == true && delta.get("master").is_some())
                || n["localFields"][k] == true
                || matches!(
                    k.as_str(),
                    "id" | "type" | "children" | "figId" | "sourceLayer" | "linked" | "localFields"
                )
            {
                continue;
            }
            if ty(n) == "instance"
                && matches!(
                    k.as_str(),
                    "x" | "y"
                        | "name"
                        | "rotation"
                        | "hidden"
                        | "locked"
                        | "fillW"
                        | "fillH"
                        | "pinX"
                        | "pinY"
                )
            {
                continue;
            }
            props[k] = v.clone()
        }
        if !props.as_object().unwrap().is_empty() {
            merge(n, &props)?;
            next.insert(id(n).to_owned(), props);
        }
    }
    if let Ok(ch) = list(n) {
        for c in ch {
            propagate(c, changes, next)?
        }
    }
    Ok(())
}
pub fn variants(doc: &mut V, ids: &[V], name: &str) -> Result<()> {
    let ids = ids
        .iter()
        .map(|value| value.as_str().context("Нужен ID компонента"))
        .collect::<Result<Vec<_>>>()?;
    let unique = ids.iter().copied().collect::<HashSet<_>>();
    ensure!(
        ids.len() >= 2 && unique.len() == ids.len(),
        "Выберите два разных компонента или больше"
    );
    let family = name.trim();
    ensure!(
        !family.is_empty() && family.chars().count() <= 100,
        "Введите имя набора вариантов"
    );
    let mut existing = HashSet::new();
    for key in &ids {
        let n = named(doc, key).context("Компонент не найден")?;
        ensure!(
            ty(n) == "component" && n.get("sourceLayer").is_none(),
            "Варианты можно создать из главных компонентов"
        );
        if !s(n, "variantSet").is_empty() {
            existing.insert(s(n, "variantSet").to_owned());
        }
    }
    ensure!(
        existing.len() <= 1,
        "Эти компоненты входят в разные наборы вариантов"
    );
    let set = existing.into_iter().next().unwrap_or_else(uid);
    fn assign(n: &mut V, ids: &HashSet<&str>, set: &str, family: &str) {
        if ty(n) == "component"
            && n.get("sourceLayer").is_none()
            && (ids.contains(id(n)) || s(n, "variantSet") == set)
        {
            n["variantSet"] = json!(set);
            n["variantFamily"] = json!(family);
        }
        if let Some(children) = n.get_mut("children").and_then(V::as_array_mut) {
            for child in children {
                assign(child, ids, set, family);
            }
        }
    }
    assign(doc, &unique, &set, family);
    Ok(())
}

fn carry_local_fields(next: &mut V, previous: &V) -> Result<()> {
    if let Some(fields) = previous["localFields"].as_object() {
        let local = fields
            .iter()
            .filter(|(field, active)| {
                active.as_bool() == Some(true)
                    && !matches!(
                        field.as_str(),
                        "id" | "type"
                            | "children"
                            | "master"
                            | "sourceLayer"
                            | "linked"
                            | "localFields"
                    )
            })
            .map(|(field, _)| (field.clone(), previous[field].clone()))
            .collect::<serde_json::Map<String, V>>();
        let names = local.keys().cloned().collect::<Vec<_>>();
        merge(next, &V::Object(local))?;
        for field in names {
            mark(next, &field);
        }
    }
    let old = kids(previous);
    let mut unique = HashMap::new();
    for child in old {
        unique
            .entry((ty(child), s(child, "name")))
            .and_modify(|candidate| *candidate = None)
            .or_insert(Some(child));
    }
    let mut counts = HashMap::new();
    for child in kids(next) {
        *counts
            .entry((ty(child).to_owned(), s(child, "name").to_owned()))
            .or_insert(0) += 1;
    }
    if let Some(children) = next.get_mut("children").and_then(V::as_array_mut) {
        for child in children {
            let key = (ty(child).to_owned(), s(child, "name").to_owned());
            if counts.get(&key) == Some(&1)
                && let Some(old) = unique
                    .get(&(key.0.as_str(), key.1.as_str()))
                    .copied()
                    .flatten()
            {
                child["id"] = old["id"].clone();
                carry_local_fields(child, old)?;
            }
        }
    }
    Ok(())
}

fn variant_deltas(next: &V, previous: &V, changes: &mut HashMap<String, V>) {
    let mut fields = serde_json::Map::new();
    for field in next
        .as_object()
        .unwrap()
        .keys()
        .chain(previous.as_object().unwrap().keys())
    {
        if field != "children" && next[field] != previous[field] {
            fields.insert(field.clone(), next[field].clone());
        }
    }
    if !fields.is_empty() {
        changes.insert(id(next).into(), V::Object(fields));
    }
    let old = kids(previous)
        .iter()
        .map(|child| (id(child), child))
        .collect::<HashMap<_, _>>();
    for child in kids(next) {
        if let Some(previous) = old.get(id(child)) {
            variant_deltas(child, previous, changes);
        }
    }
}
pub fn update(doc: &mut V, key: &str, vals: &V) -> Result<()> {
    let mut props = vals.clone();
    let mut changes = HashMap::new();
    if yes(target(doc, key)?, "linked")
        && let Some(master) = props["master"].as_str()
    {
        let template = named(doc, master)
            .filter(|v| ty(v) == "component")
            .context("Компонент не найден")?
            .clone();
        ensure!(
            named(&template, key).is_none(),
            "Циклическая связь компонентов"
        );
        let n = target(doc, key)?;
        if s(n, "master") != master {
            let previous = n.clone();
            bind(n, &template);
            carry_local_fields(n, &previous)?;
            mark(n, "master");
            variant_deltas(n, &previous, &mut changes);
        }
        take(&mut props, "master");
    }
    let n = target(doc, key)?;
    if n["sourceLayer"].is_string() {
        for k in props.as_object().context("Нужны свойства")?.keys() {
            mark(n, k)
        }
    }
    merge(n, &props)?;
    if let Some(delta) = changes.get_mut(key) {
        delta
            .as_object_mut()
            .unwrap()
            .extend(props.as_object().unwrap().clone());
    } else {
        changes.insert(key.to_owned(), props);
    }
    for _ in 0..48 {
        let mut next = HashMap::new();
        propagate(doc, &changes, &mut next)?;
        if next.is_empty() {
            return Ok(());
        }
        changes = next;
    }
    anyhow::bail!("Циклическая связь компонентов")
}
fn unbind(n: &mut V) {
    take(n, "sourceLayer");
    take(n, "localFields");
    if ty(n) == "instance" {
        n["sourceLayer"] = n["master"].clone();
        return;
    }
    if let Ok(ch) = list(n) {
        for c in ch {
            unbind(c)
        }
    }
}
pub fn detach(n: &mut V) {
    n["type"] = json!("frame");
    take(n, "linked");
    take(n, "master");
    unbind(n);
}
pub fn reset(doc: &mut V, key: &str) -> Result<()> {
    let node = named(doc, key).context("Нет экземпляра")?;
    ensure!(yes(node, "linked"), "Нужен связанный экземпляр");
    let template = named(doc, s(node, "master"))
        .filter(|v| ty(v) == "component")
        .context("Компонент не найден")?
        .clone();
    bind(target(doc, key)?, &template);
    Ok(())
}

/// A structural operation edits only the source container. Mirror the new order
/// to its dependants while reusing existing layers, ids and instance overrides.
pub type Children = HashMap<String, Vec<String>>;
pub fn snapshot(n: &V) -> Children {
    fn visit(n: &V, map: &mut Children) {
        if n["children"].is_array() {
            map.insert(id(n).into(), kids(n).iter().map(|v| id(v).into()).collect());
            for c in kids(n) {
                visit(c, map)
            }
        }
    }
    let mut result = Children::new();
    visit(n, &mut result);
    result
}
pub fn reconcile(doc: &mut V, before: Children) -> Result<()> {
    fn visit(
        n: &mut V,
        changes: &HashMap<String, Vec<V>>,
        next: &mut HashMap<String, Vec<V>>,
        budget: &mut usize,
    ) -> Result<()> {
        if let Some(source) = changes.get(s(n, "sourceLayer"))
            && !yes(&n["localFields"], "children")
        {
            let mut existing = HashMap::new();
            for c in list(n)?.drain(..) {
                existing.insert(s(&c, "sourceLayer").to_owned(), c);
            }
            let mut ordered = Vec::new();
            for template in source {
                if let Some(old) = existing.remove(id(template)) {
                    ordered.push(old)
                } else {
                    *budget += count(template);
                    ensure!(*budget < 50000, "Слишком много новых слоёв");
                    let mut copy = template.clone();
                    inherit(&mut copy);
                    ordered.push(copy)
                }
            }
            next.insert(id(n).to_owned(), ordered.clone());
            n["children"] = V::Array(ordered);
            return Ok(());
        }
        if let Ok(ch) = list(n) {
            for c in ch {
                visit(c, changes, next, budget)?
            }
        }
        Ok(())
    }
    let after = snapshot(doc);
    let mut changes = HashMap::new();
    for (key, order) in before {
        if let Some(new) = after.get(&key)
            && new != &order
        {
            let layer = target(doc, &key)?;
            if layer["sourceLayer"].is_string() {
                mark(layer, "children")
            }
            if !matches!(ty(layer), "page" | "document") {
                changes.insert(key, kids(layer).to_vec());
            }
        }
    }
    let mut budget = 0;
    for _ in 0..48 {
        if changes.is_empty() {
            return Ok(());
        }
        let mut next = HashMap::new();
        visit(doc, &changes, &mut next, &mut budget)?;
        changes = next;
    }
    anyhow::bail!("Циклическая связь компонентов")
}
pub fn create(doc: &V, instance: &mut V) -> Result<()> {
    let template = named(doc, s(instance, "master"))
        .filter(|v| ty(v) == "component")
        .context("Компонент не найден")?;
    bind(instance, template);
    Ok(())
}
