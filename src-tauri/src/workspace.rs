use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Invalid(String),
    #[error("文件已被其他操作修改，请重新打开")]
    Conflict,
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Sql(#[from] rusqlite::Error),
}
type Result<T> = std::result::Result<T, Error>;
fn invalid(msg: &str) -> Error {
    Error::Invalid(msg.into())
}

#[derive(Serialize, Debug)]
pub struct Document {
    pub id: i64,
    pub path: String,
    pub text: String,
    pub version: String,
}
fn version(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[derive(Serialize)]
pub struct ArticleEntry {
    pub path: String,
    pub id: Option<i64>,
    pub modified_ms: i64,
    pub excerpt: String,
}

fn read_article_excerpt(path: &Path) -> String {
    let Ok(file) = fs::File::open(path) else {
        return String::new();
    };
    let mut buf = Vec::new();
    if file.take(4096).read_to_end(&mut buf).is_err() {
        return String::new();
    }
    let raw = String::from_utf8_lossy(&buf);
    let text = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
    let mut lines = text.lines().peekable();
    if lines.peek().is_some_and(|l| l.trim() == "---") {
        lines.next();
        for line in lines.by_ref() {
            if line.trim() == "---" || line.trim() == "..." {
                break;
            }
        }
    }
    let mut parts = Vec::new();
    let mut char_count = 0usize;
    let mut in_fence = false;
    for line in lines {
        let trimmed = line.trim();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence || trimmed.is_empty() || trimmed.starts_with("<!--") {
            continue;
        }
        let cleaned = trimmed
            .trim_start_matches('#')
            .trim_start_matches('>')
            .trim_start_matches(['-', '*', '+'])
            .trim();
        if cleaned.is_empty() {
            continue;
        }
        parts.push(cleaned);
        char_count += cleaned.chars().count();
        if char_count >= 160 {
            break;
        }
    }
    let joined = parts.join(" ");
    let mut excerpt: String = joined.chars().take(150).collect();
    if joined.chars().count() > 150 {
        excerpt.push('…');
    }
    excerpt
}

pub struct Workspace {
    root: PathBuf,
    db: Connection,
}

pub(crate) fn checked_path(root: &Path, rel: &str, parents: bool) -> Result<PathBuf> {
    let parts: Vec<_> = rel.split('/').collect();
    let mut target = root.to_path_buf();
    for (i, part) in parts.iter().enumerate() {
        let stem = part
            .split('.')
            .next()
            .unwrap_or("")
            .trim_end()
            .to_ascii_uppercase();
        let device = matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        ) || ["COM", "LPT"].iter().any(|p| {
            stem.strip_prefix(p).is_some_and(|n| {
                matches!(
                    n,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        });
        if part.is_empty()
            || part.ends_with(['.', ' '])
            || device
            || part
                .chars()
                .any(|c| c.is_control() || "<>:\"\\|?*".contains(c))
        {
            return Err(invalid("工作区路径无效，请使用 / 分隔的相对路径"));
        }
        target.push(part);
        let last = i + 1 == parts.len();
        if last
            && !matches!(
                target
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(str::to_ascii_lowercase)
                    .as_deref(),
                Some("md" | "markdown")
            )
        {
            return Err(invalid("仅接受 Markdown 正文"));
        }
        match fs::symlink_metadata(&target) {
            Ok(meta) => {
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if meta.file_attributes() & 0x400 != 0 {
                        return Err(invalid("不允许重解析路径"));
                    }
                }
                if meta.file_type().is_symlink()
                    || (last && !meta.is_file())
                    || (!last && !meta.is_dir())
                {
                    return Err(invalid("工作区路径类型无效"));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if !last && parents {
                    fs::create_dir(&target)?;
                }
            }
            Err(e) => return Err(e.into()),
        }
    }
    Ok(target)
}
fn file_identity(path: &Path) -> Result<String> {
    let file = fs::File::open(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        };
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(format!(
            "{}:{}:{}",
            info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
        ))
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let info = file.metadata()?;
        Ok(format!("{}:{}", info.dev(), info.ino()))
    }
}
fn staged(target: &Path, bytes: &[u8]) -> Result<tempfile::NamedTempFile> {
    let mut f =
        tempfile::NamedTempFile::new_in(target.parent().ok_or_else(|| invalid("缺少父目录"))?)?;
    f.write_all(bytes)?;
    f.as_file().sync_all()?;
    Ok(f)
}
#[cfg(windows)]
fn replace_checked(temp: tempfile::NamedTempFile, file: &Path, expected: &[u8]) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;
    let parent = file.parent().ok_or_else(|| invalid("缺少父目录"))?;
    let recovery = tempfile::Builder::new()
        .prefix(".sixu-save-")
        .tempdir_in(parent)?;
    let old = recovery.path().join("previous.md");
    let wide = |p: &Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<u16>>()
    };
    let staged_path = temp.into_temp_path();
    let (dst, src, backup) = (wide(file), wide(&staged_path), wide(&old));
    // Windows can rename a file while it is open with FILE_SHARE_DELETE.
    // Keep the actual displaced file until its contents have been checked.
    let ok = unsafe {
        ReplaceFileW(
            dst.as_ptr(),
            src.as_ptr(),
            backup.as_ptr(),
            0,
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    if ok == 0 {
        let err = std::io::Error::last_os_error();
        if old.exists() {
            let path = recovery.keep();
            return Err(Error::Invalid(format!(
                "保存未完成：{err}，原文件保存在 {}",
                path.display()
            )));
        }
        return Err(err.into());
    }
    match fs::read(&old) {
        Ok(bytes) if bytes == expected => Ok(()),
        _ => {
            let path = recovery.keep();
            Err(Error::Invalid(format!(
                "保存期间文件被替换，已保留被替换的版本：{}",
                path.join("previous.md").display()
            )))
        }
    }
}
#[cfg(not(windows))]
fn replace_checked(temp: tempfile::NamedTempFile, file: &Path, expected: &[u8]) -> Result<()> {
    if fs::read(file)? != expected {
        return Err(Error::Conflict);
    }
    temp.persist(file).map_err(|e| e.error)?;
    Ok(())
}
fn read_document(tx: &Transaction, root: &Path, rel: &str) -> Result<Document> {
    let file = checked_path(root, rel, false)?;
    let text = fs::read_to_string(file)?;
    let key = rel.to_lowercase();
    tx.execute(
        "INSERT INTO article(path,path_key) VALUES(?1,?2) ON CONFLICT(path_key) DO NOTHING",
        params![rel, key],
    )?;
    let (id, path) = tx.query_row("SELECT id,path FROM article WHERE path_key=?", [key], |r| {
        Ok((r.get(0)?, r.get(1)?))
    })?;
    Ok(Document {
        id,
        path,
        version: version(text.as_bytes()),
        text,
    })
}

impl Workspace {
    pub(crate) fn transaction(&mut self) -> Result<Transaction<'_>> {
        Self::begin(&mut self.db, &self.root)
    }
    pub fn load(data: &Path) -> Result<Self> {
        let root = data.join("articles");
        fs::create_dir_all(&root)?;
        let metadata = fs::symlink_metadata(&root)?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if metadata.file_attributes() & 0x400 != 0 {
                return Err(invalid("工作区根目录不能是重解析点"));
            }
        }
        if !metadata.is_dir() {
            return Err(invalid("工作区根目录无效"));
        }
        let mut db = Connection::open(data.join("writing.sqlite3"))?;
        db.busy_timeout(Duration::from_secs(8))?;
        db.pragma_update(None, "foreign_keys", true)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        match tx.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? {
            0 => {
                tx.execute_batch(include_str!("writing.sql"))?;
                tx.execute_batch(include_str!("import/schema_v2.sql"))?
            }
            1 => tx.execute_batch(include_str!("import/schema_v2.sql"))?,
            2 | 3 => (),
            _ => return Err(invalid("不支持的写作库版本")),
        }
        if tx.pragma_query_value(None,"user_version",|r| r.get::<_,i64>(0))? == 2 {
            tx.execute_batch("ALTER TABLE source ADD COLUMN created_ms INTEGER;
                CREATE TRIGGER source_creation_time AFTER INSERT ON source WHEN NEW.created_ms IS NULL
                BEGIN UPDATE source SET created_ms=CAST(unixepoch('subsec')*1000 AS INTEGER) WHERE id=NEW.id; END;
                PRAGMA user_version=3;")?;
        }
        tx.commit()?;
        let mut this = Self { root, db };
        this.recover_moves()?;
        Ok(this)
    }
    pub(crate) fn read_text(&self, path: &str) -> Result<String> {
        Ok(fs::read_to_string(checked_path(&self.root, path, false)?)?)
    }
    pub fn list(&mut self) -> Result<Vec<ArticleEntry>> {
        use rusqlite::OptionalExtension;
        let root = self.root.clone();
        let tx = self.transaction()?;
        let mut dirs = vec![root.clone()];
        let mut entries = Vec::new();
        let mut stmt = tx.prepare("SELECT id FROM article WHERE path_key=?")?;
        while let Some(dir) = dirs.pop() {
            for entry in fs::read_dir(dir)? {
                let entry = entry?;
                let path = entry.path();
                let meta = fs::symlink_metadata(&path)?;
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if meta.file_attributes() & 0x400 != 0 {
                        continue;
                    }
                }
                if meta.is_dir() {
                    dirs.push(path);
                    continue;
                }
                if !meta.is_file()
                    || !path.extension().is_some_and(|e| {
                        e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown")
                    })
                {
                    continue;
                }
                let rel = path
                    .strip_prefix(&root)
                    .unwrap()
                    .to_str()
                    .ok_or_else(|| invalid("文件名无效"))?
                    .replace('\\', "/");
                let id = stmt
                    .query_row([rel.to_lowercase()], |r| r.get(0))
                    .optional()?;
                let modified_ms = match meta.modified()?.duration_since(std::time::UNIX_EPOCH) {
                    Ok(d) => d.as_millis() as i64,
                    Err(e) => -(e.duration().as_millis() as i64),
                };
                entries.push(ArticleEntry {
                    path: rel,
                    id,
                    modified_ms,
                    excerpt: read_article_excerpt(&path),
                });
            }
        }
        entries.sort_by(|a, b| a.path.cmp(&b.path));
        drop(stmt);
        tx.commit()?;
        Ok(entries)
    }
    pub fn open(&mut self, rel: &str) -> Result<Document> {
        let tx = Self::begin(&mut self.db, &self.root)?;
        let doc = read_document(&tx, &self.root, rel)?;
        tx.commit()?;
        Ok(doc)
    }
    pub fn create(&mut self, rel: &str, text: &str) -> Result<Document> {
        let tx = Self::begin(&mut self.db, &self.root)?;
        let file = checked_path(&self.root, rel, true)?;
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM article WHERE path_key=?)",
            [rel.to_lowercase()],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(invalid("文章路径已登记"));
        }
        staged(&file, text.as_bytes())?
            .persist_noclobber(&file)
            .map_err(|e| e.error)?;
        // An interrupted registration is completed when the file is next opened.
        let doc = read_document(&tx, &self.root, rel)?;
        tx.commit()?;
        Ok(doc)
    }
    pub fn save(&mut self, id: i64, expected: &str, text: &str) -> Result<Document> {
        let tx = Self::begin(&mut self.db, &self.root)?;
        let rel: String =
            tx.query_row("SELECT path FROM article WHERE id=?", [id], |r| r.get(0))?;
        let file = checked_path(&self.root, &rel, false)?;
        let mut options = fs::OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.share_mode(1 | 4);
        }
        let mut lock = options.open(&file)?;
        let mut bytes = Vec::new();
        lock.read_to_end(&mut bytes)?;
        if version(&bytes) != expected {
            return Err(Error::Conflict);
        }
        if text.as_bytes() != bytes {
            let temp = staged(&file, text.as_bytes())?;
            if same_file::Handle::from_file(lock.try_clone()?)?
                != same_file::Handle::from_path(&file)?
            {
                return Err(Error::Conflict);
            }
            drop(lock);
            replace_checked(temp, &file, &bytes)?;
        }
        let doc = Document {
            id,
            path: rel,
            version: version(text.as_bytes()),
            text: text.into(),
        };
        tx.commit()?;
        Ok(doc)
    }
    pub fn delete_article(&mut self, rel: &str) -> Result<()> {
        use rusqlite::OptionalExtension;
        let file = checked_path(&self.root, rel, false)?;
        let tx = self.transaction()?;
        let key = rel.to_lowercase();
        let article_id: Option<i64> = tx
            .query_row("SELECT id FROM article WHERE path_key=?", [&key], |r| r.get(0))
            .optional()?;
        if let Some(id) = article_id {
            let has_table = |name: &str| -> rusqlite::Result<bool> {
                Ok(tx
                    .query_row(
                        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
                        [name],
                        |_| Ok(()),
                    )
                    .optional()?
                    .is_some())
            };
            if has_table("import_card_origin")? {
                tx.execute(
                    "DELETE FROM import_card_origin WHERE idea IN (SELECT id FROM idea WHERE article=?)",
                    [id],
                )?;
            }
            for table in [
                "import_resume_message",
                "import_resume",
                "import_adoption",
                "import_link",
                "import_revision",
                "import_project",
            ] {
                if has_table(table)? {
                    tx.execute(&format!("DELETE FROM {table} WHERE article=?"), [id])?;
                }
            }
            tx.execute("DELETE FROM chapter_item WHERE article=?", [id])?;
            tx.execute("DELETE FROM chapter WHERE article=?", [id])?;
            tx.execute("DELETE FROM idea WHERE article=?", [id])?;
            tx.execute("DELETE FROM article_source WHERE article=?", [id])?;
            tx.execute("DELETE FROM article_discussion WHERE article=?", [id])?;
            tx.execute("DELETE FROM pending_move WHERE article=?", [id])?;
            tx.execute("DELETE FROM article WHERE id=?", [id])?;
        }
        match fs::remove_file(&file) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
        tx.commit()?;
        Ok(())
    }

    pub fn rename(&mut self, id: i64, new_path: &str) -> Result<()> {
        let tx = Self::begin(&mut self.db, &self.root)?;
        let old: String =
            tx.query_row("SELECT path FROM article WHERE id=?", [id], |r| r.get(0))?;
        if old == new_path {
            return Ok(());
        }
        let dest = checked_path(&self.root, new_path, true)?;
        if dest.try_exists()? {
            return Err(invalid("目标文件已存在"));
        }
        let identity = file_identity(&checked_path(&self.root, &old, false)?)?;
        let key = new_path.to_lowercase();
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM article WHERE path_key=?)",
            [&key],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(invalid("目标路径已登记"));
        }
        tx.execute(
            "INSERT INTO pending_move VALUES(?1,?2,?3,?4,?5)",
            params![id, old, new_path, key, identity],
        )?;
        tx.commit()?;
        self.recover_moves()
    }
    fn recover_moves(&mut self) -> Result<()> {
        Self::begin(&mut self.db, &self.root)?.commit()?;
        Ok(())
    }
    fn begin<'a>(db: &'a mut Connection, root: &Path) -> Result<Transaction<'a>> {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let pending = tx
            .prepare("SELECT article,old_path,new_path,new_key,file_identity FROM pending_move")?
            .query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (id, old, new, key, identity) in pending {
            let from = checked_path(root, &old, false)?;
            let to = checked_path(root, &new, false)?;
            if from.try_exists()? {
                if file_identity(&from)? != identity {
                    tx.execute("DELETE FROM pending_move WHERE article=?", [id])?;
                    tx.commit()?;
                    return Err(Error::Conflict);
                }
                if !to.try_exists()? {
                    if let Err(e) = fs::hard_link(&from, &to) {
                        tx.execute("DELETE FROM pending_move WHERE article=?", [id])?;
                        tx.commit()?;
                        return Err(e.into());
                    }
                }
                if !same_file::is_same_file(&from, &to)? {
                    tx.execute("DELETE FROM pending_move WHERE article=?", [id])?;
                    tx.commit()?;
                    return Err(Error::Conflict);
                }
                fs::remove_file(&from)?;
            } else if !to.is_file() || file_identity(&to)? != identity {
                tx.execute("DELETE FROM pending_move WHERE article=?", [id])?;
                tx.commit()?;
                return Err(invalid("重命名中断，文件身份无法确认"));
            }
            tx.execute(
                "UPDATE article SET path=?1,path_key=?2 WHERE id=?3",
                params![new, key, id],
            )?;
            tx.execute("DELETE FROM pending_move WHERE article=?", [id])?;
        }
        Ok(tx)
    }
}

#[cfg(test)]
#[path = "workspace_tests.rs"]
mod tests;
