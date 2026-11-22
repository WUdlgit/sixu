#[path = "../import/mod.rs"]
mod import;
use std::path::PathBuf;
fn main() {
    if let Err(e) = execute() {
        eprintln!("{e}");
        std::process::exit(1);
    }
}
fn execute() -> import::Result<()> {
    let mut args = std::env::args_os().skip(1);
    let mut opt = import::Options {
        source: PathBuf::from(args.next().ok_or(
            "用法: sixu-import SOURCE EMPTY_DEST [--workspace-copy DIR] [--workspace-key OLD_ROOT]",
        )?),
        destination: PathBuf::from(args.next().ok_or("缺少目标目录")?),
        ..Default::default()
    };
    while let Some(flag) = args.next() {
        let v = args.next().ok_or("选项缺少参数")?;
        if flag == "--workspace-copy" {
            opt.workspace_copy = Some(v.into());
        } else if flag == "--workspace-key" {
            opt.workspace_key = Some(v.into_string().map_err(|_| "旧路径无效")?);
        } else {
            return import::fail("未知选项");
        }
    }
    let report = import::run(&opt)?;
    println!(
        "{} files, {} issues; {}",
        report.files.len(),
        report.issues.len(),
        opt.destination.join("import-report.json").display()
    );
    if !report.verified {
        std::process::exit(2);
    }
    Ok(())
}
