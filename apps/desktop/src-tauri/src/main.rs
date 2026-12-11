// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new("mcp")) {
        liteexplorer_lib::run();
        return;
    }
    match (args.next(), args.next(), args.next()) {
        (Some(flag), Some(root), None) if flag == "--root" => {
            if let Err(error) = liteexplorer_lib::run_mcp(root.into()) {
                eprintln!("Lite Explorer MCP: {error}");
                std::process::exit(1);
            }
        }
        _ => {
            eprintln!("Usage: liteexplorer mcp --root <absolute folder>");
            std::process::exit(2);
        }
    }
}
