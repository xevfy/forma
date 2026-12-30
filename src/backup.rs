//! Consistent SQLite snapshots include WAL contents, undo history, and media.
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OpenFlags};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

fn directory(conn: &Connection) -> Result<PathBuf> {
    Ok(Path::new(conn.path().context("Нет пути базы данных")?)
        .parent()
        .context("Нет каталога базы данных")?
        .join("backups"))
}

fn snapshots(dir: &Path) -> Result<Vec<(String, SystemTime)>> {
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if valid_name(&name) && entry.file_type()?.is_file() {
            let modified = entry.metadata()?.modified()?;
            entries.push((name, modified));
        }
    }
    entries.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.0.cmp(&a.0)));
    Ok(entries)
}

fn valid_name(name: &str) -> bool {
    (name.starts_with("auto-") || name.starts_with("manual-"))
        && name.ends_with(".sqlite3")
        && name.len() < 100
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-.".contains(&c))
        && !name.contains("..")
}

pub fn create(conn: &Connection, automatic: bool) -> Result<Value> {
    let dir = directory(conn)?;
    fs::create_dir_all(&dir)?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let name = if automatic {
        format!("auto-{}.sqlite3", now / 86400)
    } else {
        format!("manual-{now}-{}.sqlite3", uuid::Uuid::new_v4())
    };
    let target = dir.join(&name);
    if !target.exists() {
        let temporary = dir.join(format!(".pending-{}", uuid::Uuid::new_v4()));
        let result = (|| -> Result<()> {
            conn.backup(
                rusqlite::MAIN_DB,
                &temporary,
                None::<fn(rusqlite::backup::Progress)>,
            )?;
            let check = Connection::open_with_flags(&temporary, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            ensure!(
                check.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? == "ok",
                "Ошибка проверки резервной копии"
            );
            drop(check);
            fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&temporary)?
                .sync_all()?;
            // Both paths share a filesystem. Linking publishes a complete file
            // atomically and never overwrites a concurrent process's snapshot.
            if let Err(error) = fs::hard_link(&temporary, &target)
                && error.kind() != std::io::ErrorKind::AlreadyExists
            {
                return Err(error.into());
            }
            Ok(())
        })();
        let _ = fs::remove_file(&temporary);
        result?;
        let mut daily = 0;
        let mut manual = 0;
        for (old, _) in snapshots(&dir)? {
            let (count, limit) = if old.starts_with("auto-") {
                (&mut daily, 7)
            } else {
                (&mut manual, 3)
            };
            *count += 1;
            if *count > limit {
                fs::remove_file(dir.join(old))?;
            }
        }
    }
    Ok(json!({"name":name,"path":target}))
}

pub fn list(conn: &Connection) -> Result<Value> {
    let dir = directory(conn)?;
    let items = snapshots(&dir)?.into_iter().map(|(name, time)| {
        let time = time.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
        json!({"size":fs::metadata(dir.join(&name)).map(|m|m.len()).unwrap_or(0),"automatic":name.starts_with("auto-"),"name":name,"time":time})
    }).collect::<Vec<_>>();
    Ok(json!({"path":dir,"items":items}))
}

pub fn open(conn: &Connection, name: &str) -> Result<Connection> {
    ensure!(valid_name(name), "Выберите резервную копию из списка");
    let path = directory(conn)?.join(name);
    ensure!(
        fs::symlink_metadata(&path)?.is_file(),
        "Ожидался файл резервной копии"
    );
    let snapshot = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    snapshot.busy_timeout(Duration::from_secs(5))?;
    Ok(snapshot)
}
