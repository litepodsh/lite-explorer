// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{path::Path, process::ExitCode};

fn main() -> ExitCode {
    let mut args = std::env::args_os().peekable();
    let program = args.next().unwrap_or_default();
    if args.peek().is_none() && Path::new(&program).ends_with("lite-explorer") {
        return liteexplorer_lib::run_cli(["--help".into()].into_iter());
    }
    // Finder can pass a process serial number on launch.
    if args.peek().is_none_or(|arg| {
        Path::new(arg).is_absolute()
            || cfg!(target_os = "macos") && arg.to_string_lossy().starts_with("-psn_")
    }) {
        liteexplorer_lib::run();
        return ExitCode::SUCCESS;
    }
    liteexplorer_lib::run_cli(args)
}
