use crate::{model::*, render};
use anyhow::{Context, Result, bail, ensure};
use flate2::{Compression, read::ZlibDecoder, write::ZlibEncoder};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde_json::{Value as V, json};
use std::io::{Read, Write};
pub struct Store(pub Connection, pub Option<SceneRevision>);
pub struct SceneRevision {
    pub file: String,
    pub page: String,
    pub rev: i64,
    pub scene: render::EditorScene,
}
pub struct Change {
    pub file: String,
    pub rev: i64,
    pub created: Vec<String>,
    pub editor: Option<(V, render::EditorScene)>,
}
// Keep media immutable across revisions. An undo record holds only the keys;
// portable .forma files and MCP rendering still receive self-contained documents.
fn pack(conn: &Connection, v: &V) -> Result<Vec<u8>> {
    let mut body = Vec::new();
    if let Some(images) = v.get("images").and_then(V::as_object) {
        let mut core: serde_json::Map<String, V> = v
            .as_object()
            .unwrap()
            .iter()
            .filter(|(k, _)| *k != "images")
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let mut ids = serde_json::Map::new();
        for (key, image) in images {
            let exists: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM image_store WHERE doc=? AND id=?)",
                params![id(v), key],
                |r| r.get(0),
            )?;
            if !exists {
                conn.execute(
                    "INSERT INTO image_store(doc,id,source) VALUES(?,?,?)",
                    params![
                        id(v),
                        key,
                        image.as_str().context("Нет данных изображения")?
                    ],
                )?;
            }
            ids.insert(key.clone(), V::Null);
        }
        core.insert("images".into(), V::Object(ids));
        serde_json::to_writer(&mut body, &core)?;
    } else {
        serde_json::to_writer(&mut body, v)?;
    }
    ensure!(body.len() <= 64000000, "Слои проекта превышают 64 МБ");
    let mut enc = ZlibEncoder::new(Vec::new(), Compression::fast());
    enc.write_all(&body)?;
    Ok(enc.finish()?)
}
fn unpack(conn: &Connection, key: &str, b: Vec<u8>, known: &[V]) -> Result<V> {
    let mut bytes = Vec::new();
    ZlibDecoder::new(&b[..]).read_to_end(&mut bytes)?;
    let mut doc: V = serde_json::from_slice(&bytes)?;
    if let Some(images) = doc.get_mut("images").and_then(V::as_object_mut) {
        let mut find =
            conn.prepare_cached("SELECT source FROM image_store WHERE doc=? AND id=?")?;
        for (id, source) in images {
            if source.is_null() && !known.iter().any(|k| k.as_str() == Some(id.as_str())) {
                *source = V::String(
                    find.query_row(params![key, id], |row| row.get(0))
                        .context("Не найдено изображение проекта")?,
                )
            }
        }
    }
    Ok(doc)
}
fn verify(v: &mut V) -> Result<()> {
    validate(v)?;
    for p in kids(v) {
        render::scene(v, p, true)?;
    }
    Ok(())
}
pub fn selected<'a>(doc: &'a V, key: &str) -> &'a V {
    kids(doc)
        .iter()
        .find(|p| id(p) == key)
        .unwrap_or(&kids(doc)[0])
}
fn active(conn: &Connection) -> Result<String> {
    Ok(conn.query_row("SELECT value FROM prefs WHERE k='active'", [], |r| r.get(0))?)
}
fn read(conn: &Connection, doc: &str) -> Result<(V, i64, i64)> {
    let (b,rev,head)=conn.query_row("SELECT body,tick,head FROM files f JOIN steps s ON s.doc=f.id AND s.pos=f.head WHERE f.id=?",[doc],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).context("Файл не найден")?;
    Ok((unpack(conn, doc, b, &[])?, rev, head))
}
fn save(conn: &Connection, v: &V, head: i64, label: &str) -> Result<()> {
    let key = id(v);
    conn.execute(
        "DELETE FROM steps WHERE doc=?1 AND (pos>=?2 OR pos<=?2-120)",
        params![key, head],
    )?;
    conn.execute(
        "INSERT INTO steps(doc,pos,label,body) VALUES(?,?,?,?)",
        params![key, head, label, pack(conn, v)?],
    )?;
    conn.execute("INSERT INTO files(id,name,head) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET name=?2,head=?3,tick=tick+1,modified=unixepoch()",params![key,s(v,"name"),head])?;
    Ok(())
}
fn editor_state(conn: &Connection, key: &str, known: &[V], doc: Option<V>) -> Result<V> {
    let (b, rev, page, sel, undo, redo) = conn
        .query_row(
            "SELECT CASE WHEN ?2 THEN NULL ELSE body END,tick,page,selection,
         EXISTS(SELECT 1 FROM steps WHERE doc=f.id AND pos=f.head-1),
         EXISTS(SELECT 1 FROM steps WHERE doc=f.id AND pos=f.head+1)
         FROM files f JOIN steps s ON s.doc=f.id AND s.pos=f.head WHERE f.id=?1",
            params![key, doc.is_some()],
            |r| {
                Ok((
                    r.get::<_, Option<Vec<u8>>>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, bool>(4)?,
                    r.get::<_, bool>(5)?,
                ))
            },
        )
        .context("Файл не найден")?;
    let d = if let Some(mut doc) = doc {
        if let Some(images) = doc.get_mut("images").and_then(V::as_object_mut) {
            for id in known.iter().filter_map(V::as_str) {
                if let Some(source) = images.get_mut(id) {
                    *source = V::Null;
                }
            }
        }
        doc
    } else {
        unpack(conn, key, b.context("Нет сохранённой версии")?, known)?
    };
    let mut state = json!({"rev":rev,"page":id(selected(&d,&page)),"selection":serde_json::from_str::<V>(&sel)?,"undo":undo,"redo":redo});
    state["doc"] = d;
    Ok(state)
}
impl Store {
    pub fn open() -> Result<Self> {
        let dir = if let Some(dir) = std::env::var_os("FORMA_HOME") {
            std::path::PathBuf::from(dir)
        } else {
            dirs::data_local_dir()
                .context("Нет каталога данных")?
                .join("FormaStudio")
        };
        std::fs::create_dir_all(&dir)?;
        let mut c = Connection::open(dir.join("studio.sqlite3"))?;
        c.busy_timeout(std::time::Duration::from_secs(5))?;
        // Snapshot the previous schema before making any changes to it.
        if c.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='files')",
            [],
            |r| r.get::<_, bool>(0),
        )? && let Err(error) = crate::backup::create(&c, true)
        {
            eprintln!("Forma backup: {error:#}");
        }
        c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
        CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,name TEXT,head INTEGER,tick INTEGER DEFAULT 1,modified INTEGER DEFAULT (unixepoch()),page TEXT DEFAULT '',selection TEXT DEFAULT '[]');
        CREATE TABLE IF NOT EXISTS steps(doc TEXT,pos INTEGER,label TEXT,stamp INTEGER DEFAULT (unixepoch()),body BLOB,PRIMARY KEY(doc,pos));
        CREATE TABLE IF NOT EXISTS library(file TEXT PRIMARY KEY,starred INTEGER DEFAULT 0,archived INTEGER DEFAULT 0,folder TEXT DEFAULT '');
        CREATE TABLE IF NOT EXISTS folders(name TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS image_store(doc TEXT NOT NULL,id TEXT NOT NULL,source TEXT NOT NULL,PRIMARY KEY(doc,id));
        CREATE TABLE IF NOT EXISTS prefs(k TEXT PRIMARY KEY,value TEXT);")?;
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if tx.query_row("SELECT COUNT(*) FROM files", [], |r| r.get::<_, i64>(0))? == 0 {
            let mut d: V = serde_json::from_str(include_str!("../ui/demo.json"))?;
            verify(&mut d)?;
            save(&tx, &d, 1, "Первый макет")?;
            tx.execute("INSERT OR REPLACE INTO prefs VALUES('active',?)", [id(&d)])?;
            tx.execute(
                "UPDATE files SET page=?,selection=? WHERE id=?",
                params![
                    id(&kids(&d)[0]),
                    json!([id(&kids(&kids(&d)[0])[0])]).to_string(),
                    id(&d)
                ],
            )?;
        }
        tx.commit()?;
        Ok(Self(c, None))
    }
    pub fn key(&self, q: &V) -> Result<String> {
        if s(q, "file").is_empty() {
            active(&self.0)
        } else {
            Ok(s(q, "file").to_owned())
        }
    }
    pub fn files(&self) -> Result<V> {
        let mut stmt = self
            .0
            .prepare("SELECT id,name,tick,modified FROM files ORDER BY modified DESC,rowid DESC")?;
        let rows=stmt.query_map([],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"rev":r.get::<_,i64>(2)?,"time":r.get::<_,i64>(3)?})))?;
        Ok(json!({"active":active(&self.0)?,"files":rows.collect::<Result<Vec<_>,_>>()?}))
    }
    pub fn create(&mut self, mut d: V) -> Result<String> {
        ensure!(d.is_object(), "Документ должен быть объектом");
        d["id"] = json!(uid());
        verify(&mut d)?;
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        save(&tx, &d, 1, "Создание")?;
        tx.execute("UPDATE prefs SET value=? WHERE k='active'", [id(&d)])?;
        tx.commit()?;
        Ok(id(&d).into())
    }
    pub fn backup_files(&self, snapshot: &str) -> Result<V> {
        let conn = crate::backup::open(&self.0, snapshot)?;
        let mut statement = conn.prepare("SELECT id,name FROM files ORDER BY name,id")?;
        let rows = statement.query_map([], |row| {
            Ok(json!({"id":row.get::<_,String>(0)?,"name":row.get::<_,String>(1)?}))
        })?;
        Ok(json!(rows.collect::<Result<Vec<_>, _>>()?))
    }
    pub fn recover(&mut self, snapshot: &str, source: &str) -> Result<String> {
        let conn = crate::backup::open(&self.0, snapshot)?;
        let (mut doc, _, _) = read(&conn, source)?;
        doc["name"] = json!(format!("{} · Восстановлено", s(&doc, "name")));
        self.create(doc)
    }
    pub fn state(&self, key: &str) -> Result<V> {
        self.editor_state(key, &[])
    }
    pub fn editor_state(&self, key: &str, known: &[V]) -> Result<V> {
        editor_state(&self.0, key, known, None)
    }
    pub fn change(&mut self, q: &V, source: &str, include_editor: bool) -> Result<Change> {
        let key = self.key(q)?;
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let (mut d, rev, head) = read(&tx, &key)?;
        ensure!(
            Some(rev) == q["rev"].as_i64(),
            "Конфликт версий. Прочитайте файл ещё раз. Текущая версия {rev}"
        );
        let mut created = Vec::new();
        let mut rendered = None;
        let editor_page = if include_editor {
            tx.query_row("SELECT page FROM files WHERE id=?", [&key], |r| {
                r.get::<_, String>(0)
            })?
        } else {
            String::new()
        };
        match s(q, "action") {
            "edit" => {
                let page = id(selected(&d, s(q, "page"))).to_owned();
                ensure!(
                    s(q, "page").is_empty() || page == s(q, "page"),
                    "Страница не найдена"
                );
                created = edit(&mut d, &page, &q["ops"])?;
                let visible_page = id(selected(&d, &editor_page));
                for p in kids(&d) {
                    if include_editor && id(p) == visible_page {
                        rendered = Some(render::editor_scene(&d, p)?);
                    } else {
                        render::scene(&d, p, true)?;
                    }
                }
                let label = s(q, "label").chars().take(100).collect::<String>();
                save(&tx, &d, head + 1, &format!("{source}{label}"))?
            }
            "undo" | "redo" => {
                let to = head + if q["action"] == "undo" { -1 } else { 1 };
                let b = tx
                    .query_row(
                        "SELECT body FROM steps WHERE doc=? AND pos=?",
                        params![key, to],
                        |r| r.get(0),
                    )
                    .context("Нет такой версии")?;
                d = unpack(&tx, &key, b, &[])?;
                tx.execute(
                    "UPDATE files SET name=?,head=?,tick=tick+1,modified=unixepoch() WHERE id=?",
                    params![s(&d, "name"), to, key],
                )?;
            }
            "restore" => {
                let b = tx
                    .query_row(
                        "SELECT body FROM steps WHERE doc=? AND pos=?",
                        params![key, q["pos"].as_i64()],
                        |r| r.get(0),
                    )
                    .context("Версия не найдена")?;
                d = unpack(&tx, &key, b, &[])?;
                save(&tx, &d, head + 1, "Восстановление версии")?
            }
            _ => bail!("Недопустимая команда"),
        }
        let editor = if include_editor {
            let scene = match rendered {
                Some(scene) => scene,
                None => render::editor_scene(&d, selected(&d, &editor_page))?,
            };
            let known = q["knownImages"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default();
            Some((editor_state(&tx, &key, known, Some(d))?, scene))
        } else {
            None
        };
        tx.commit()?;
        Ok(Change {
            file: key,
            rev: rev + 1,
            created,
            editor,
        })
    }
    pub fn history(&self, key: &str) -> Result<V> {
        let mut stmt=self.0.prepare("SELECT pos,label,stamp,pos=head FROM steps JOIN files ON id=doc WHERE doc=? ORDER BY pos DESC")?;
        let rows=stmt.query_map([key],|r|Ok(json!({"pos":r.get::<_,i64>(0)?,"label":r.get::<_,String>(1)?,"time":r.get::<_,i64>(2)?,"current":r.get::<_,bool>(3)?})))?;
        Ok(json!(rows.collect::<Result<Vec<_>, _>>()?))
    }
    pub fn select(&self, key: &str, q: &V) -> Result<()> {
        self.0.execute(
            "UPDATE files SET page=?,selection=? WHERE id=?",
            params![s(q, "page"), q["selection"].to_string(), key],
        )?;
        Ok(())
    }
    pub fn changed(&self, q: &V) -> Result<bool> {
        let key = active(&self.0)?;
        if key != s(q, "file") {
            return Ok(true);
        }
        let tick = self
            .0
            .query_row("SELECT tick FROM files WHERE id=?", [key], |r| {
                r.get::<_, i64>(0)
            })
            .optional()?;
        Ok(tick != q["rev"].as_i64())
    }
    pub fn switch(&self, key: &str) -> Result<()> {
        ensure!(self.0.execute("UPDATE prefs SET value=?1 WHERE k='active' AND EXISTS (SELECT 1 FROM files WHERE id=?1)",[key])?==1,"Файл не найден");
        Ok(())
    }
}

impl Store {
    pub fn library(&self) -> Result<V> {
        let mut files = self.files()?;
        let mut catalog = self
            .0
            .prepare("SELECT starred,archived,folder FROM library WHERE file=?")?;
        for entry in files["files"].as_array_mut().unwrap() {
            let (star, archived, folder) = catalog
                .query_row([id(entry)], |r| {
                    Ok((
                        r.get::<_, bool>(0)?,
                        r.get::<_, bool>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })
                .optional()?
                .unwrap_or_default();
            entry["starred"] = json!(star);
            entry["archived"] = json!(archived);
            entry["folder"] = json!(folder);
        }
        let mut folders = self
            .0
            .prepare("SELECT name FROM folders ORDER BY name COLLATE NOCASE")?;
        let names = folders
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        files["folders"] = json!(names);
        Ok(files)
    }
    pub fn organize(&mut self, q: &V) -> Result<V> {
        let name = s(q, "name").trim();
        let key = s(q, "file");
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        match s(q, "kind") {
            "folder" => {
                ensure!(
                    !name.is_empty() && name.len() <= 150,
                    "Укажите название папки"
                );
                tx.execute("INSERT INTO folders(name) VALUES(?)", [name])
                    .context("Такая папка уже есть")?;
            }
            "renameFolder" => {
                ensure!(
                    !name.is_empty() && name.len() <= 150,
                    "Укажите название папки"
                );
                tx.execute(
                    "UPDATE folders SET name=? WHERE name=?",
                    params![name, s(q, "old")],
                )
                .context("Такая папка уже есть")?;
                tx.execute(
                    "UPDATE library SET folder=? WHERE folder=?",
                    params![name, s(q, "old")],
                )?;
            }
            "unfolder" => {
                tx.execute("UPDATE library SET folder='' WHERE folder=?", [name])?;
                tx.execute("DELETE FROM folders WHERE name=?", [name])?;
            }
            "starred" | "archived" | "move" => {
                tx.execute(
                    "INSERT OR IGNORE INTO library(file) SELECT id FROM files WHERE id=?",
                    [key],
                )?;
                let sql = match s(q, "kind") {
                    "starred" => "UPDATE library SET starred=1-starred WHERE file=?1",
                    "archived" => "UPDATE library SET archived=1-archived WHERE file=?1",
                    _ => "UPDATE library SET folder=?2 WHERE file=?1",
                };
                if q["kind"] == "move" {
                    tx.execute(sql, params![key, name])?;
                } else {
                    tx.execute(sql, [key])?;
                }
            }
            _ => bail!("Неизвестная команда"),
        }
        tx.commit()?;
        self.library()
    }
    pub fn workspace(&self, q: &V) -> Result<V> {
        if q["value"].is_object() {
            let data = q["value"].to_string();
            ensure!(data.len() < 2_000_000, "Слишком много вкладок");
            self.0.execute(
                "INSERT OR REPLACE INTO prefs(k,value) VALUES('workspace',?)",
                [data],
            )?;
            return Ok(V::Null);
        }
        let saved = self
            .0
            .query_row("SELECT value FROM prefs WHERE k='workspace'", [], |r| {
                r.get::<_, String>(0)
            })
            .optional()?;
        Ok(saved
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or(json!({})))
    }
}
