use super::{fail, Result};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
pub type Inventory = BTreeMap<String, String>;
pub fn hash(path: &Path) -> Result<String> {
    let mut f = fs::File::open(path)?;
    let mut digest = Sha256::new();
    std::io::copy(&mut f, &mut digest)?;
    Ok(format!("{:x}", digest.finalize()))
}
pub(crate) fn regular(path: &Path) -> Result<fs::Metadata> {
    let meta = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return fail("目录含重解析点，需单独指定普通文件副本");
        }
    }
    if meta.file_type().is_symlink() || !(meta.is_file() || meta.is_dir()) {
        return fail("不支持符号链接或特殊文件");
    }
    Ok(meta)
}
pub fn inventory(root: &Path) -> Result<Inventory> {
    fn visit(root: &Path, path: &Path, map: &mut Inventory) -> Result<()> {
        let meta = regular(path)?;
        if path != root {
            let name = path
                .strip_prefix(root)?
                .to_str()
                .ok_or("非 Unicode 路径")?
                .replace('\\', "/");
            map.insert(
                name,
                if meta.is_file() {
                    hash(path)?
                } else {
                    "directory".into()
                },
            );
        }
        if meta.is_dir() {
            for item in fs::read_dir(path)? {
                visit(root, &item?.path(), map)?;
            }
        }
        Ok(())
    }
    let mut result = Inventory::new();
    visit(root, root, &mut result)?;
    Ok(result)
}
pub fn tree(src: &Path, dst: &Path) -> Result<Inventory> {
    let before = inventory(src)?;
    fs::create_dir_all(dst)?;
    for (name, digest) in &before {
        let to = dst.join(name);
        if digest == "directory" {
            fs::create_dir_all(to)?;
        } else {
            fs::create_dir_all(to.parent().ok_or("目标缺父目录")?)?;
            fs::copy(src.join(name), to)?;
        }
    }
    if before != inventory(dst)? || before != inventory(src)? {
        return fail("输入在复制时发生变化，未发布");
    }
    Ok(before)
}
fn portable(name: &str) -> bool {
    !name.is_empty()
        && name.split('/').all(|part| {
            let stem = part
                .split('.')
                .next()
                .unwrap_or("")
                .trim_end()
                .to_uppercase();
            !part.is_empty()
                && !part.ends_with(['.', ' '])
                && !part
                    .chars()
                    .any(|c| c.is_control() || "\\:<>\"|?*".contains(c))
                && !matches!(
                    stem.as_str(),
                    "NUL" | "AUX" | "CON" | "PRN" | "CONOUT$" | "CONIN$"
                )
                && !["COM", "LPT"].iter().any(|s| {
                    stem.strip_prefix(s).is_some_and(|n| {
                        matches!(
                            n,
                            "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                        )
                    })
                })
        })
}
pub fn unpack(src: &Path, dst: &Path) -> Result<()> {
    let mut archive = zip::ZipArchive::new(fs::File::open(src)?)?;
    let mut keys = BTreeSet::new();
    let mut expanded = 0u64;
    for n in 0..archive.len() {
        let mut entry = archive.by_index(n)?;
        let name = entry.name().trim_end_matches('/').to_owned();
        if !portable(&name) || !keys.insert(name.to_lowercase()) || entry.is_symlink() {
            return fail("归档含非法路径、重复路径或链接");
        }
        let path = dst.join(&name);
        if entry.is_dir() {
            fs::create_dir_all(path)?;
            continue;
        }
        expanded = expanded.checked_add(entry.size()).ok_or("归档过大")?;
        if expanded > 64u64 << 30 {
            return fail("解压总量超过 64 GiB");
        }
        fs::create_dir_all(path.parent().ok_or("归档路径无父目录")?)?;
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)?;
        let size = entry.size();
        if std::io::copy(&mut (&mut entry).take(size + 1), &mut f)? != size {
            return fail("归档长度不匹配");
        }
        f.flush()?;
    }
    Ok(())
}
pub fn absolute_target(path: &Path) -> Result<PathBuf> {
    let path = std::path::absolute(path)?;
    let parent = path.parent().ok_or("目标不能是根目录")?.canonicalize()?;
    Ok(parent.join(path.file_name().ok_or("缺少目标名")?))
}
