use crate::{components, model::*};
use anyhow::{Context, Result, ensure};
use serde_json::{Value as V, json};

pub const FIELDS: &[&str] = &[
    "font",
    "fontSize",
    "weight",
    "lineHeight",
    "spacing",
    "italic",
    "underline",
    "textAlign",
    "textVertical",
];

fn refresh(node: &mut V, style: &str, props: &V) -> Result<()> {
    if ty(node) == "text" && s(node, "textStyle") == style {
        merge(node, props)?;
    }
    if let Some(children) = node.get_mut("children").and_then(V::as_array_mut) {
        for child in children {
            refresh(child, style, props)?;
        }
    }
    Ok(())
}

pub fn edit(doc: &mut V, op: &V) -> Result<()> {
    let style_id = id(op);
    match s(op, "mode") {
        "save" => {
            ensure!(
                !style_id.is_empty()
                    && style_id.len() <= 100
                    && style_id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b)),
                "Неверный ID стиля текста"
            );
            let name = s(op, "name").trim();
            ensure!(
                !name.is_empty() && name.chars().count() <= 100,
                "Введите имя стиля"
            );
            let source = named(doc, s(op, "source"))
                .filter(|n| ty(n) == "text")
                .context("Выберите текстовый слой")?;
            let props = V::Object(
                FIELDS
                    .iter()
                    .map(|&field| (field.into(), source[field].clone()))
                    .collect(),
            );
            if !doc["textStyles"].is_object() {
                doc["textStyles"] = json!({});
            }
            ensure!(
                doc["textStyles"].get(style_id).is_some()
                    || doc["textStyles"].as_object().unwrap().len() < 1000,
                "В проекте слишком много текстовых стилей"
            );
            doc["textStyles"][style_id] = json!({"name":name, "props":props});
            let mut styled = props;
            styled["textStyle"] = json!(style_id);
            refresh(doc, style_id, &styled)?;
        }
        "apply" => {
            let mut props = if style_id.is_empty() {
                json!({})
            } else {
                let style = doc["textStyles"][style_id]["props"]
                    .as_object()
                    .context("Стиль текста не найден")?;
                V::Object(
                    FIELDS
                        .iter()
                        .map(|&field| (field.into(), style.get(field).cloned().unwrap_or(V::Null)))
                        .collect(),
                )
            };
            props["textStyle"] = if style_id.is_empty() {
                V::Null
            } else {
                json!(style_id)
            };
            let ids = op["ids"].as_array().context("Выберите текстовые слои")?;
            ensure!(!ids.is_empty(), "Выберите текстовые слои");
            for key in ids
                .iter()
                .map(|id| id.as_str().context("Неверный ID текстового слоя"))
            {
                let key = key?;
                ensure!(
                    named(doc, key).is_some_and(|node| ty(node) == "text"),
                    "Стиль применяется к тексту"
                );
                components::update(doc, key, &props)?;
            }
        }
        "remove" => {
            let styles = doc["textStyles"]
                .as_object_mut()
                .context("Стиль текста не найден")?;
            ensure!(styles.remove(style_id).is_some(), "Стиль текста не найден");
            refresh(doc, style_id, &json!({"textStyle":null}))?;
        }
        _ => anyhow::bail!("Неизвестная операция со стилем текста"),
    }
    Ok(())
}
