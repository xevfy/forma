#![cfg_attr(
    all(target_os = "windows", feature = "desktop", not(debug_assertions)),
    windows_subsystem = "windows"
)]
mod animation;
mod backup;
mod component_library;
mod components;
#[cfg(feature = "desktop")]
mod desktop;
mod geometry;
mod layout;
mod mcp;
mod model;
mod render;
mod storage;
mod svg_import;
mod text_styles;
use anyhow::{Context, Result, bail, ensure};
use model::*;
use serde_json::{Value as V, json};
use std::io::{BufRead, Write};
use storage::{SceneRevision, Store, selected};

fn editor_response(
    db: &mut Store,
    q: &V,
    mut state: V,
    scene: render::EditorScene,
    created: Vec<String>,
) -> V {
    let file = id(&state["doc"]);
    let page = s(&state, "page");
    let rev = state["rev"].as_i64().unwrap_or_default();
    let changes = db.1.as_ref().and_then(|before| {
        (before.file == file && before.page == page && q["sceneBase"].as_i64() == Some(before.rev))
            .then(|| scene.changes_from(&before.scene))
            .flatten()
    });
    if yes(q, "trackScene") {
        let stamp = SceneRevision {
            file: file.into(),
            page: page.into(),
            rev,
            scene,
        };
        if let Some(changes) = changes {
            state["sceneChanges"] = changes;
        } else {
            state["scene"] = json!(stamp.scene.markup);
        }
        db.1 = Some(stamp);
    } else {
        state["scene"] = V::String(scene.markup);
        db.1 = None;
    }
    state["created"] = json!(created);
    state
}
fn request(db: &mut Store, q: &V) -> Result<V> {
    let mut key = db.key(q)?;
    match s(q, "action") {
        "config" => {
            let path = mcp::executable()?;
            return Ok(json!({
                "path":path, "db":db.0.path(), "platform":std::env::consts::OS,
                "mp4":animation::ffmpeg().is_some()
            }));
        }
        "files" => return db.files(),
        "mcp_check" => return mcp::check(q["file"].as_str()),
        "library_components" => return Ok(component_library::catalog(&db.state(&key)?["doc"])),
        "copy_library_component" => return component_library::copy(&db.state(&key)?["doc"], id(q)),
        "sample" => {
            let st = db.state(&key)?;
            let d = &st["doc"];
            let node = named(d, s(q, "id")).unwrap_or_else(|| selected(d, s(&st, "page")));
            let sampled =
                if let Some(source) = named(d, s(q, "from")).filter(|_| !s(q, "from").is_empty()) {
                    animation::tween(
                        d,
                        source,
                        node,
                        animation::ease(f(q, "progress", 1.), s(q, "easing")),
                    )
                } else {
                    animation::sample(d, node, num(q, "time"))
                };
            let mut poses = serde_json::Map::new();
            fn pose(n: &V, out: &mut serde_json::Map<String, V>) {
                out.insert(
                    id(n).into(),
                    V::Object(
                        animation::PROPERTIES
                            .iter()
                            .filter_map(|k| n.get(*k).map(|v| ((*k).into(), v.clone())))
                            .collect(),
                    ),
                );
                for c in kids(n) {
                    pose(c, out)
                }
            }
            pose(&sampled, &mut poses);
            return Ok(
                json!({"scene":render::scene(d,&sampled,true)?,"poses":poses,"w":sampled["w"],"h":sampled["h"]}),
            );
        }
        #[cfg(feature = "desktop")]
        "save_animation" => {
            let st = db.state(&key)?;
            let d = &st["doc"];
            let node = named(d, s(q, "id")).context("Выберите фрейм")?;
            ensure!(
                ty(node) == "frame" || ty(node) == "component",
                "Для экспорта выберите фрейм"
            );
            let format = s(q, "format");
            ensure!(["gif", "mp4"].contains(&format), "Выберите GIF или MP4");
            let path = rfd::FileDialog::new()
                .set_title("Экспорт анимации")
                .set_file_name(format!("animation.{format}"))
                .add_filter(format, &[format])
                .save_file();
            if let Some(path) = path {
                animation::export(
                    d,
                    node,
                    &path,
                    format,
                    f(q, "duration", animation::duration(node)),
                    q["fps"].as_u64().unwrap_or(30) as u32,
                    f(q, "scale", 1.),
                )?;
                return Ok(json!(path));
            }
            return Ok(V::Null);
        }
        "appearance" => return Ok(V::Null),
        "backups" => return backup::list(&db.0),
        "backup" => return backup::create(&db.0, false),
        "backup_files" => return db.backup_files(s(q, "snapshot")),
        "recover" => key = db.recover(s(q, "snapshot"), s(q, "source"))?,
        "convert" => return convert_preview(q),
        "preview_page" => {
            let mut d = blank("Просмотр");
            d["colors"] = q["colors"].clone();
            if let Some(images) = q.get("images") {
                d["images"] = images.clone()
            }
            d["children"] = json!([q["page"]]);
            validate(&mut d)?;
            return thumbnail(&d);
        }
        "library" => return db.library(),
        "organize" => return db.organize(q),
        "workspace" => return db.workspace(q),
        "thumbnail" => return library_cover(&db.state(&key)?["doc"]),
        "open" => db.switch(&key)?,
        "new" => key = db.create(blank(s(q, "name")))?,
        "import" => key = db.create(q["doc"].clone())?,
        "demo" => key = db.create(serde_json::from_str(include_str!("../ui/demo.json"))?)?,
        "clone" => {
            let mut d = db.state(&key)?["doc"].take();
            d["name"] = json!(format!("{} · Копия", s(&d, "name")));
            key = db.create(d)?
        }
        "select" => {
            db.select(&key, q)?;
            return Ok(V::Null);
        }
        "poll" => {
            if !db.changed(q)? {
                return Ok(V::Null);
            }
            key = db.key(&V::Null)?
        }
        "points" => {
            return geometry::points(named(&db.state(&key)?["doc"], id(q)).context("Нет контура")?);
        }
        "history" => return db.history(&key),
        "edit" | "undo" | "redo" | "restore" => {
            let change = db.change(q, "", true)?;
            let (state, scene) = change.editor.context("Нет состояния редактора")?;
            return Ok(editor_response(db, q, state, scene, change.created));
        }
        "load" => {}
        "code" | "export" | "preview" => {
            let st = db.state(&key)?;
            let d = &st["doc"];
            let n = named(d, s(q, "id")).context("Выберите фрейм или слой")?;
            if q["action"] == "preview" {
                return Ok(json!(render::scene(d, n, true)?));
            }
            let format = s(q, "format");
            let data = match format {
                "forma" => serde_json::to_string_pretty(d)?,
                "svg" | "png" => render::scene(d, n, false)?,
                "css" => render::css(d, n),
                "html" => render::html(d, n)?,
                _ => bail!("Неверный формат"),
            };
            if q["action"] == "code" {
                return Ok(json!(data));
            }
            #[cfg(feature = "desktop")]
            {
                let name = s(n, "name")
                    .chars()
                    .map(|c| {
                        if c.is_alphanumeric() || c == '-' || c == ' ' {
                            c
                        } else {
                            '_'
                        }
                    })
                    .take(100)
                    .collect::<String>();
                let path = rfd::FileDialog::new()
                    .set_title("Экспорт")
                    .set_file_name(format!("{name}.{format}"))
                    .add_filter(format, [format].as_slice())
                    .save_file();
                if let Some(p) = path {
                    let bytes = if format == "png" {
                        render::png(&data, f(q, "scale", 1.))?
                    } else {
                        data.into_bytes()
                    };
                    std::fs::write(&p, bytes)?;
                    return Ok(json!(p));
                }
                return Ok(V::Null);
            }
            #[cfg(not(feature = "desktop"))]
            bail!("Desktop required");
        }
        _ => bail!("Неизвестный запрос"),
    }
    let known = if s(q, "file") == key
        && matches!(
            s(q, "action"),
            "edit" | "undo" | "redo" | "restore" | "poll" | "load"
        ) {
        q["knownImages"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
    } else {
        &[]
    };
    let state = db.editor_state(&key, known)?;
    let p = selected(&state["doc"], s(&state, "page"));
    let scene = render::editor_scene(&state["doc"], p)?;
    Ok(editor_response(db, q, state, scene, Vec::new()))
}
fn run() -> Result<()> {
    match std::env::args().nth(1).as_deref() {
        Some("--version" | "-V") => {
            println!("Forma {}", env!("CARGO_PKG_VERSION"));
            return Ok(());
        }
        Some("--help" | "-h") => {
            println!(
                "Forma {}\n\nforma              Open the desktop editor\nforma --mcp [--file ID] Start the stdio MCP server\nforma --bridge     Start the JSON test bridge\nforma --dev        Reload UI sources in a live build\nforma --version    Print the version\n\nFORMA_HOME sets the workspace data directory.",
                env!("CARGO_PKG_VERSION")
            );
            return Ok(());
        }
        _ => {}
    }
    let mut db = Store::open()?;
    match std::env::args().nth(1).as_deref() {
        Some("--mcp") => {
            let args = std::env::args().skip(2).collect::<Vec<_>>();
            match args.as_slice() {
                [] => mcp::serve(db, None),
                [flag, file] if flag == "--file" && !file.is_empty() => mcp::serve(db, Some(file)),
                _ => bail!("Usage: forma --mcp [--file ID]"),
            }
        }
        Some("--bridge") => {
            for line in std::io::stdin().lock().lines() {
                let req: V = serde_json::from_str(&line?)?;
                ensure!(
                    req["action"] != "export" && req["action"] != "save_animation",
                    "Native file dialog disabled in bridge mode"
                );
                let r = request(&mut db, &req)
                    .map(|data| json!({"data":data}))
                    .unwrap_or_else(|e| json!({"error":e.to_string()}));
                println!("{r}");
                std::io::stdout().flush()?;
            }
            Ok(())
        }
        #[cfg(feature = "desktop")]
        _ => desktop::start(db),
        #[cfg(not(feature = "desktop"))]
        _ => bail!("Use --mcp"),
    }
}
fn main() {
    if let Err(e) = run() {
        eprintln!("Forma: {e:#}");
        std::process::exit(1)
    }
}

// Only the project browser may choose a representative frame. The import
// comparison must always show the complete selected page.
fn library_cover(doc: &V) -> Result<V> {
    let visible = |n: &V| !yes(n, "hidden") && f(n, "opacity", 1.) > 0.;
    let Some(page) = kids(doc).iter().find(|p| kids(p).iter().any(visible)) else {
        return Ok(V::Null);
    };
    let [_, _, w, h] = bounds(kids(page));
    if !(0.42..=4.5).contains(&(w / h)) {
        let mut frames = kids(page)
            .iter()
            .filter(|n| visible(n) && ty(n) == "frame" && num(n, "w") > 0. && num(n, "h") > 0.);
        if let (Some(first), Some(_)) = (frames.next(), frames.next()) {
            return render_thumbnail(doc, first);
        }
    }
    render_thumbnail(doc, page)
}

fn thumbnail(doc: &V) -> Result<V> {
    let Some(page) = kids(doc).iter().find(|p| !kids(p).is_empty()) else {
        return Ok(V::Null);
    };
    render_thumbnail(doc, page)
}

fn render_thumbnail(doc: &V, node: &V) -> Result<V> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let svg = render::scene(doc, node, false)?;
    if svg.len() > 700_000 {
        let [_, _, width, height] = if ty(node) == "page" {
            bounds(kids(node))
        } else {
            [0., 0., num(node, "w"), num(node, "h")]
        };
        if let Ok(bytes) = render::raster(&svg, (640. / width.max(height)).min(1.0)) {
            return Ok(json!(format!(
                "data:image/png;base64,{}",
                STANDARD.encode(bytes)
            )));
        }
    }
    Ok(json!(format!(
        "data:image/svg+xml;base64,{}",
        STANDARD.encode(svg)
    )))
}
pub fn convert_preview(q: &V) -> Result<V> {
    ensure!(s(q, "format") == "svg", "Поддерживается только SVG");
    let svg = s(q, "data");
    ensure!(svg.len() <= 96 * 1024 * 1024, "Файл SVG больше 96 МБ");
    let mut d = svg_import::decode(svg, s(q, "name"))?;
    check_size(&d)?;
    let thumb = thumbnail(&d)?;
    d["preview"] = thumb;
    Ok(d)
}
