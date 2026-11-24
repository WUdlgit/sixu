use crate::{
    fail,
    files::{self, Inventory},
    Result,
};
use rusqlite::{Connection, DatabaseName, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use zip::{write::SimpleFileOptions, ZipWriter};

const DAY: u64 = 86_400_000;
const KEEP: usize = 7;
const TREES: &[&str] = &["articles", "legacy-assets", "original"];
const CONFIG: &[&str] = &["import-report.json", "restore-report.json"];
#[derive(Serialize, Deserialize)]
struct Manifest {
    format: String,
    version: u32,
    profile: String,
    created_ms: u64,
    files: Inventory,
}
#[derive(Serialize)]
pub struct Candidate {
    pub file: PathBuf,
    pub error: Option<String>,
}
fn now() -> Result<u64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_millis()
        .try_into()?)
}
fn identity(path: &Path) -> Result<String> {
    let p = std::path::absolute(path)?;
    let normalized = p
        .canonicalize()
        .unwrap_or(p)
        .to_string_lossy()
        .replace('\\', "/")
        .trim_start_matches("//?/")
        .to_lowercase();
    Ok(format!("{:x}", Sha256::digest(normalized.as_bytes())))
}
fn open_read(path: &Path) -> Result<Connection> {
    files::regular(path)?;
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON")?;
    Ok(db)
}
fn verify_db(root: &Path, name: &str) -> Result<()> {
    let db = open_read(&root.join(name))?;
    if db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? != "ok" {
        return fail("SQLite 页完整性校验失败");
    }
    if db.prepare("PRAGMA foreign_key_check")?.exists([])? {
        return fail("SQLite 存在孤立外键");
    }
    if name == "settings.sqlite3" {
        db.prepare("SELECT key,value FROM settings LIMIT 0")?;
        return Ok(());
    }
    let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if !matches!(version, 1 | 2 | 3) {
        return fail("未知写作数据库版本");
    }
    for table in [
        "source",
        "highlight",
        "chapter",
        "chapter_item",
        "idea",
        "discussion",
        "message",
        "article_source",
        "article_discussion",
    ] {
        db.prepare(&format!("SELECT * FROM {table} LIMIT 0"))?;
    }
    if db.prepare("SELECT 1 FROM pending_move")?.exists([])? {
        return fail("有待完成的文章重命名");
    }
    let mut q = db.prepare("SELECT path FROM article")?;
    for row in q.query_map([], |r| r.get::<_, String>(0))? {
        let p = row?;
        if p.contains('\\')
            || p.contains(':')
            || p.split('/').any(|x| x.is_empty() || x == "." || x == "..")
            || !root.join("articles").join(p).is_file()
        {
            return fail("文章索引与工作区文件不一致");
        }
    }
    Ok(())
}
fn check_payload(root: &Path) -> Result<()> {
    if !root.join("articles").is_dir() {
        return fail("正文目录缺失");
    }
    verify_db(root, "writing.sqlite3").map_err(|e| format!("写作数据库：{e}"))?;
    if root.join("settings.sqlite3").exists() {
        verify_db(root, "settings.sqlite3").map_err(|e| format!("设置数据库：{e}"))?;
    }
    for &name in CONFIG {
        let p = root.join(name);
        if p.exists() {
            let v: serde_json::Value = serde_json::from_reader(fs::File::open(p)?)
                .map_err(|e| format!("{name} 配置损坏：{e}"))?;
            if !v.is_object() || v["format"] != 1 || v["verified"] != true {
                return fail(&format!("{name} 配置无效"));
            }
        }
    }
    Ok(())
}
fn snapshot_db(root: &Path, name: &str, out: &Path) -> Result<()> {
    let copy = out.join(name);
    open_read(&root.join(name))?.backup(DatabaseName::Main, &copy, None)?;
    // The online backup includes committed WAL pages. Make the standalone copy independent of sidecars.
    let db = Connection::open_with_flags(copy, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    let mode: String = db.query_row("PRAGMA journal_mode=DELETE", [], |r| r.get(0))?;
    if mode != "delete" {
        return fail("无法将快照整理为单文件数据库");
    }
    Ok(())
}
fn freeze(root: &Path, settings: &Path, out: &Path) -> Result<()> {
    files::regular(root)?;
    // All normal writing commands acquire BEGIN IMMEDIATE before changing files or relations.
    // A separate read connection supplies the SQLite online backup while writers wait.
    let mut reservations = Vec::new();
    for name in ["writing.sqlite3", "settings.sqlite3"] {
        let owner = if name == "settings.sqlite3" {
            settings
        } else {
            root
        };
        let path = owner.join(name);
        if name == "settings.sqlite3" && !path.exists() {
            continue;
        }
        files::regular(&path)?;
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|e| format!("{name}: {e}"))?;
        conn.busy_timeout(Duration::from_secs(4))?;
        conn.execute_batch("PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE")
            .map_err(|e| format!("{name}: {e}"))?;
        reservations.push((name, owner, conn));
    }
    let settings_present = reservations
        .iter()
        .any(|(n, _, _)| *n == "settings.sqlite3");
    check_payload(root)?;
    fs::create_dir(out)?;
    for (name, owner, _) in &reservations {
        snapshot_db(owner, name, out)?;
    }
    for &name in TREES {
        let dir = root.join(name);
        if dir.exists() {
            files::tree(&dir, &out.join(name))?;
        }
    }
    for &name in CONFIG {
        let p = root.join(name);
        if p.exists() {
            files::regular(&p)?;
            fs::copy(p, out.join(name))?;
        }
    }
    // Also detect changes made directly by another editor, outside SQLite locking.
    for &name in TREES.iter().chain(CONFIG) {
        let src = root.join(name);
        let dst = out.join(name);
        if src.exists() != dst.exists() {
            return fail("备份期间文件集合发生变化");
        }
        if src.is_dir() && files::inventory(&src)? != files::inventory(&dst)? {
            return fail("备份期间工作区发生变化");
        }
        if src.is_file() && files::hash(&src)? != files::hash(&dst)? {
            return fail("备份期间配置发生变化");
        }
    }
    if settings.join("settings.sqlite3").exists() != settings_present {
        return fail("备份期间设置库发生变化");
    }
    drop(reservations);
    check_payload(out)
}
fn pack(path: &Path, payload: &Path, m: &Manifest) -> Result<()> {
    let f = fs::File::create(path)?;
    let mut z = ZipWriter::new(f);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    z.start_file("manifest.json", options)?;
    z.write_all(&serde_json::to_vec(m)?)?;
    for (name, hash) in &m.files {
        let entry = format!("payload/{name}");
        if hash == "directory" {
            z.add_directory(format!("{entry}/"), options)?;
        } else {
            z.start_file(entry, options)?;
            std::io::copy(&mut fs::File::open(payload.join(name))?, &mut z)?;
        }
        #[cfg(test)]
        if std::env::var_os("SIXU_STAGE4_CRASH_TEST").is_some() {
            std::process::exit(74);
        }
    }
    z.finish()?.sync_all()?;
    Ok(())
}
fn unpack_checked(snapshot: &Path, stage: &Path, profile: Option<&str>) -> Result<Manifest> {
    files::unpack(snapshot, stage)?;
    let m: Manifest = serde_json::from_reader(fs::File::open(stage.join("manifest.json"))?)?;
    if m.format != "sixu-writer-backup" || m.version != 1 || profile.is_some_and(|p| p != m.profile)
    {
        return fail("快照格式或工作区标识不匹配");
    }
    let payload = stage.join("payload");
    for key in m.files.keys() {
        let top = key.split('/').next().unwrap_or("");
        if !TREES.contains(&top)
            && !(key == top
                && (CONFIG.contains(&top) || matches!(top, "writing.sqlite3" | "settings.sqlite3")))
        {
            return fail("未知的快照数据路径");
        }
    }
    if files::inventory(&payload)? != m.files {
        return fail("文件清单与 SHA-256 校验失败");
    }
    check_payload(&payload)?;
    Ok(m)
}
fn check(path: &Path, profile: &str) -> Result<Manifest> {
    let temp = tempfile::tempdir()?;
    unpack_checked(path, temp.path(), Some(profile))
}
fn paths(store: &Path, profile: &str) -> Result<Vec<(u64, PathBuf)>> {
    let mut found = Vec::new();
    if !store.exists() {
        return Ok(found);
    }
    for item in fs::read_dir(store)? {
        let item = item?;
        let name = item.file_name();
        let Some(name) = name.to_str() else { continue };
        let Some(stamp) = name
            .strip_prefix(&format!("{profile}-"))
            .and_then(|n| n.strip_suffix(".sixubackup"))
            .and_then(|n| n.parse::<u64>().ok())
        else {
            continue;
        };
        if item.file_type()?.is_file() {
            found.push((stamp, item.path()));
        }
    }
    found.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(found)
}
pub fn list(root: &Path, store: &Path) -> Result<Vec<Candidate>> {
    let profile = identity(root)?;
    let mut result = Vec::new();
    for (_, file) in paths(store, &profile)? {
        let error = check(&file, &profile).err().map(|e| e.to_string());
        result.push(Candidate { file, error });
    }
    Ok(result)
}
pub fn create(root: &Path, store: &Path, automatic: bool) -> Result<Option<PathBuf>> {
    create_with_settings(root, root, store, automatic)
}
pub fn create_with_settings(
    root: &Path,
    settings: &Path,
    store: &Path,
    automatic: bool,
) -> Result<Option<PathBuf>> {
    let root = root.canonicalize()?;
    let target = std::path::absolute(store)?;
    if target.starts_with(&root) {
        return fail("备份目录必须位于工作区外");
    }
    fs::create_dir_all(&target)?;
    let store = target.canonicalize()?;
    if store.starts_with(&root) || root.starts_with(&store) {
        return fail("备份库与工作区不能重叠");
    }
    let profile = identity(&root)?;
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(store.join(format!("{profile}.lock")))?;
    lock.try_lock()
        .map_err(|e| format!("备份库正在使用：{e}"))?;
    let instant = now()?;
    let previous = paths(&store, &profile)?;
    if automatic {
        for (stamp, file) in &previous {
            if *stamp > instant {
                continue;
            }
            if instant - stamp >= DAY {
                break;
            }
            if check(file, &profile).is_ok() {
                return Ok(None);
            }
        }
    }
    let mut stamp = instant;
    let mut path;
    loop {
        path = store.join(format!("{profile}-{stamp}.sixubackup"));
        if !path.exists() {
            break;
        }
        stamp += 1;
    }
    let staging = tempfile::Builder::new()
        .prefix(".sixu-pending-")
        .tempdir_in(&store)?;
    let payload = staging.path().join("payload");
    freeze(&root, settings, &payload)?;
    let manifest = Manifest {
        format: "sixu-writer-backup".into(),
        version: 1,
        profile: profile.clone(),
        created_ms: stamp,
        files: files::inventory(&payload)?,
    };
    let pending = staging.path().join("pending");
    pack(&pending, &payload, &manifest)?;
    check(&pending, &profile)?;
    fs::rename(pending, &path)?;
    let mut healthy = 1;
    for (_, file) in previous {
        if check(&file, &profile).is_ok() {
            healthy += 1;
            if healthy > KEEP {
                fs::remove_file(file)?;
            }
        }
    }
    Ok(Some(path))
}
pub fn restore(root: &Path, store: &Path, target: &Path) -> Result<PathBuf> {
    let profile = identity(root)?;
    let dest = files::absolute_target(target)?;
    if dest.exists() {
        files::regular(&dest)?;
    }
    let original = if root.exists() {
        root.canonicalize()?
    } else {
        files::absolute_target(root)?
    };
    let catalog = store.canonicalize()?;
    for p in [&original, &catalog] {
        if dest.starts_with(p) || p.starts_with(&dest) {
            return fail("恢复目标与原件或备份库重叠");
        }
    }
    if dest.exists() && (!dest.is_dir() || fs::read_dir(&dest)?.next().is_some()) {
        return fail("恢复目标必须为空");
    }
    let mut rejected = Vec::new();
    for (_, file) in paths(store, &profile)? {
        let stage = tempfile::tempdir_in(dest.parent().ok_or("目标无父目录")?)?;
        match unpack_checked(&file, stage.path(), Some(&profile)) {
            Ok(_) => {
                let payload = stage.path().join("payload");
                if !payload.join("restore-report.json").exists() {
                    fs::write(
                        payload.join("restore-report.json"),
                        serde_json::to_vec_pretty(
                            &serde_json::json!({"format":1,"verified":true,"snapshot":file.file_name().and_then(|s|s.to_str()),"skipped":rejected}),
                        )?,
                    )?;
                }
                if dest.exists() {
                    fs::remove_dir(&dest)?;
                }
                fs::rename(payload, &dest)?;
                return Ok(file);
            }
            Err(e) => rejected.push(format!("{}: {e}", file.display())),
        }
    }
    fail(&format!("无可恢复快照：{}", rejected.join("；")))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interrupted_archive_does_not_displace_good_snapshot() {
        const FLAG: &str = "SIXU_STAGE4_CRASH_TEST";
        if let Some(base) = std::env::var_os(FLAG) {
            let base = PathBuf::from(base);
            create(&base.join("profile"), &base.join("store"), false).unwrap();
            panic!("fault did not fire");
        }
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("profile");
        let store = temp.path().join("store");
        fs::create_dir_all(root.join("articles")).unwrap();
        fs::write(root.join("articles/a.md"), b"before").unwrap();
        let db = Connection::open(root.join("writing.sqlite3")).unwrap();
        db.execute_batch(include_str!("writing.sql")).unwrap();
        db.execute("INSERT INTO article VALUES(1,'a.md','a.md')", [])
            .unwrap();
        drop(db);
        let first = create(&root, &store, false).unwrap().unwrap();
        let old = files::hash(&first).unwrap();
        fs::write(root.join("articles/a.md"), b"after").unwrap();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "backup::tests::interrupted_archive_does_not_displace_good_snapshot",
            ])
            .env(FLAG, temp.path())
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(74));
        assert_eq!(files::hash(&first).unwrap(), old);
        assert_eq!(list(&root, &store).unwrap().len(), 1);
        let dest = temp.path().join("restored");
        assert!(same_file::is_same_file(restore(&root, &store, &dest).unwrap(), first).unwrap());
        assert_eq!(fs::read(dest.join("articles/a.md")).unwrap(), b"before");
        assert!(create(&root, &store, false).unwrap().is_some());
    }
}
