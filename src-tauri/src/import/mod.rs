use sixu_writer::files;
#[cfg(test)]
mod interruption;
mod mapping;
use files::{absolute_target, hash, tree, unpack, Inventory};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};
pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
pub fn fail<T>(s: &str) -> Result<T> {
    Err(s.to_owned().into())
}
#[derive(Default)]
pub struct Options {
    pub source: PathBuf,
    pub destination: PathBuf,
    pub workspace_copy: Option<PathBuf>,
    pub workspace_key: Option<String>,
}
#[derive(Serialize, Deserialize, Default)]
pub struct Report {
    pub format: u32,
    pub fingerprint: String,
    pub workspace_key: String,
    pub files: Inventory,
    pub preserved: Inventory,
    pub snapshot_hash: String,
    pub assets: Inventory,
    pub missing_columns: BTreeMap<String, Vec<String>>,
    pub mapped: BTreeMap<String, usize>,
    pub archived_tables: BTreeMap<String, usize>,
    pub archived_fields: BTreeMap<String, Vec<String>>,
    pub issues: Vec<String>,
    pub verified: bool,
}
fn json(path: &Path) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
fn norm(s: &str) -> String {
    s.replace('\\', "/")
        .trim_end_matches('/')
        .trim_start_matches("//?/")
        .to_lowercase()
}
fn digest_json(value: &impl Serialize) -> Result<String> {
    use sha2::{Digest, Sha256};
    Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(value)?)))
}
fn disjoint(input: &Path, dest: &Path) -> Result<()> {
    let input = input.canonicalize()?;
    if dest.starts_with(&input) || input.starts_with(dest) {
        return fail("来源和目标不允许重叠");
    }
    Ok(())
}
pub fn run(opt: &Options) -> Result<Report> {
    let source = opt.source.canonicalize()?;
    let dest = absolute_target(&opt.destination)?;
    disjoint(&source, &dest)?;
    let archive = source.is_file();
    if archive
        && !source
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("ngbackup"))
    {
        return fail("需要 .ngbackup 或关闭旧版后的数据目录副本");
    }
    let source_inventory = if archive {
        BTreeMap::from([("archive".into(), hash(&source)?)])
    } else {
        files::inventory(&source)?
    };
    let local_store = if !archive && source.join("store.json").exists() {
        json(&source.join("store.json"))?
    } else {
        Value::Null
    };
    let configured = local_store
        .get("workspacePath")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());
    let custom = opt.workspace_copy.clone();
    if configured.is_some() && custom.is_none() {
        return fail("自定义工作区需要 --workspace-copy 指向已关闭的独立副本");
    }
    if let Some(p) = &custom {
        disjoint(p, &dest)?;
    }
    let custom_inventory = custom.as_ref().map(|p| files::inventory(p)).transpose()?;
    let fingerprint = digest_json(&(
        source_inventory.clone(),
        &custom_inventory,
        &opt.workspace_key,
        if archive {
            None
        } else {
            Some(norm(&source.to_string_lossy()))
        },
    ))?;
    let receipt = dest.join("import-report.json");
    if receipt.is_file() {
        let report: Report = serde_json::from_slice(&fs::read(receipt)?)?;
        if report.format == 1 && fingerprint == report.fingerprint {
            let current_assets = if dest.join("legacy-assets").exists() {
                files::inventory(&dest.join("legacy-assets"))?
            } else {
                Inventory::new()
            };
            if report.preserved != files::inventory(&dest.join("original"))?
                || report.files != files::inventory(&dest.join("articles"))?
                || report.assets != current_assets
                || report.snapshot_hash != hash(&dest.join("writing.sqlite3"))?
            {
                return fail("来源曾经导入，目标已变化；保留现有内容");
            }
            return Ok(report);
        }
        return fail("目标已含其他来源，拒绝覆盖");
    }
    if dest.exists() && (!dest.is_dir() || fs::read_dir(&dest)?.next().is_some()) {
        return fail("导入目标必须为空");
    }
    let temp = tempfile::Builder::new()
        .prefix(".sixu-import-")
        .tempdir_in(dest.parent().ok_or("目标无父目录")?)?;
    let stage = temp.path().join("ready");
    let originals = stage.join("original");
    fs::create_dir_all(&originals)?;
    let container = temp.path().join("unpacked");
    let profile = if archive {
        let copy = originals.join("source.ngbackup");
        fs::copy(&source, &copy)?;
        if hash(&copy)? != source_inventory["archive"]
            || hash(&source)? != source_inventory["archive"]
        {
            return fail("归档复制不一致");
        }
        unpack(&copy, &container)?;
        let manifest = json(&container.join("manifest.json"))?;
        if manifest["format"] != "notegen-backup"
            || manifest["version"] != 1
            || manifest["workspaceIncluded"] != true
        {
            return fail("未知备份格式、版本或备份未包含工作区");
        }
        container.join("app-data")
    } else {
        let copy = originals.join("profile");
        if tree(&source, &copy)? != source_inventory {
            return fail("配置目录发生变化");
        }
        copy
    };
    let store = if profile.join("store.json").exists() {
        json(&profile.join("store.json"))?
    } else {
        Value::Null
    };
    let stored = store
        .get("workspacePath")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());
    let archive_custom =
        archive && json(&container.join("manifest.json"))?["workspaceWasCustom"] == true;
    let workspace = if let Some(p) = &custom {
        let copy = originals.join("workspace");
        if Some(tree(p, &copy)?) != custom_inventory {
            return fail("外部工作区发生变化");
        }
        copy
    } else if archive && container.join("workspace").is_dir() {
        container.join("workspace")
    } else if archive_custom {
        let original_root = stored
            .ok_or("包内自定义目录缺少原工作区路径，请指定 --workspace-copy 与 --workspace-key")?;
        let normalized = norm(original_root);
        let (_, child) = normalized
            .split_once("/com.sixu.desktop/")
            .ok_or("归档未含独立 workspace，无法定位自定义工作区，请提供副本")?;
        if child
            .split('/')
            .any(|s| s.is_empty() || s == "." || s == ".." || s.contains(':'))
        {
            return fail("自定义工作区路径无效");
        }
        profile.join(child)
    } else {
        profile.join("article")
    };
    let mut report = Report {
        format: 1,
        fingerprint,
        ..Default::default()
    };
    let articles = stage.join("articles");
    report.files = tree(&workspace, &articles)?;
    for name in ["image", "recordings", "screenshot", "attachments"] {
        let p = profile.join(name);
        if p.is_dir() {
            tree(&p, &stage.join("legacy-assets").join(name))?;
        }
    }
    // SQLite may checkpoint a WAL while opening it. Only disposable copies are opened.
    let dbdir = temp.path().join("db");
    fs::create_dir(&dbdir)?;
    for suffix in ["", "-wal", "-shm"] {
        let name = format!("note.db{suffix}");
        if profile.join(&name).is_file() {
            fs::copy(profile.join(&name), dbdir.join(name))?;
        }
    }
    let mut old =
        Connection::open_with_flags(dbdir.join("note.db"), OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    old.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    if old.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? != "ok" {
        return fail("旧库完整性检查失败");
    }
    let key = opt.workspace_key.as_deref().or(stored).map(norm);
    report.workspace_key = match key {
        Some(k) => k,
        None => {
            // Default backup contains no original absolute path. Accept only an unambiguous legacy profile suffix.
            let mut keys = mapping::workspace_keys(&old)?;
            keys.retain(|k| k.ends_with("/com.sixu.desktop/article"));
            match keys.len() {
                0 => String::new(),
                1 => keys.remove(0),
                _ => return fail("多个旧默认工作区，请显式指定 --workspace-key"),
            }
        }
    };
    let mut out = Connection::open(stage.join("writing.sqlite3"))?;
    out.execute_batch("PRAGMA foreign_keys=ON")?;
    let tx = out.transaction()?;
    tx.execute_batch(include_str!("../writing.sql"))?;
    tx.execute_batch(include_str!("schema_v2.sql"))?;
    mapping::convert(&mut old, &tx, &mut report)?;
    if tx.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
        r.get::<_, i64>(0)
    })? != 0
    {
        return fail("目标库外键检查失败");
    }
    tx.commit()?;
    drop(out);
    if report.files != files::inventory(&articles)? {
        return fail("正文和附件双向对账失败");
    }
    report.assets = if stage.join("legacy-assets").exists() {
        files::inventory(&stage.join("legacy-assets"))?
    } else {
        Inventory::new()
    };
    report.preserved = files::inventory(&originals)?;
    report.snapshot_hash = hash(&stage.join("writing.sqlite3"))?;
    report.verified = report.issues.is_empty();
    if archive {
        if hash(&source)? != source_inventory["archive"] {
            return fail("导入期间来源归档发生变化");
        }
    } else if files::inventory(&source)? != source_inventory {
        return fail("导入期间来源目录发生变化");
    }
    if let Some(p) = &custom {
        if Some(files::inventory(p)?) != custom_inventory {
            return fail("导入期间工作区副本发生变化");
        }
    }
    fs::write(
        stage.join("import-report.json"),
        serde_json::to_vec_pretty(&report)?,
    )?;
    #[cfg(test)]
    if std::env::var_os("SIXU_IMPORT_TEST_ABORT_BEFORE_PUBLISH").is_some() {
        std::process::exit(74);
    }
    // Rename inside one parent volume; never replace an occupied profile.
    if dest.exists() {
        fs::remove_dir(&dest)?;
    }
    fs::rename(stage, dest)?;
    Ok(report)
}
