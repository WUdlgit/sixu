use sixu_writer::backup;
use std::path::PathBuf;
fn main() {
    if let Err(e) = run() {
        eprintln!("{e}");
        std::process::exit(1);
    }
}
fn run() -> sixu_writer::Result<()> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() < 3 {
        return Err(
            "用法：sixu-backup create|auto|list PROFILE STORE，或 restore PROFILE STORE EMPTY_DEST"
                .into(),
        );
    }
    let root = PathBuf::from(&args[1]);
    let store = PathBuf::from(&args[2]);
    match (args[0].to_str(), args.len()) {
        (Some("create" | "auto"), 3) => match backup::create(&root, &store, args[0] == "auto")? {
            Some(p) => println!("{}", p.display()),
            None => println!("已有 24 小时内通过校验的快照"),
        },
        (Some("list"), 3) => println!(
            "{}",
            serde_json::to_string_pretty(&backup::list(&root, &store)?)?
        ),
        (Some("restore"), 4) => println!(
            "已恢复 {}",
            backup::restore(&root, &store, &PathBuf::from(&args[3]))?.display()
        ),
        _ => return Err("命令或参数数量无效".into()),
    }
    Ok(())
}
