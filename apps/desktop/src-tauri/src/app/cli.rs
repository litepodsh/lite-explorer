use std::{
    ffi::OsString,
    io::{self, Write},
    path::PathBuf,
    process::ExitCode,
};

use serde_json::json;

use super::agent_files::{SharedFolder, PAGE_SIZE, SEARCH_LIMIT, TEXT_LIMIT};

#[tauri::command]
pub fn agent_executable(_app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "linux")]
    if let Some(path) = tauri::Manager::env(&_app).appimage {
        return path
            .into_string()
            .map_err(|_| "The AppImage path is not valid Unicode".into());
    }
    std::env::current_exe()
        .map_err(|error| error.to_string())?
        .into_os_string()
        .into_string()
        .map_err(|_| "The executable path is not valid Unicode".into())
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
pub fn install_user_cli(app: &tauri::AppHandle) {
    use tauri::Manager;

    if cfg!(debug_assertions) || unsafe { libc::geteuid() } == 0 {
        return;
    }
    #[cfg(target_os = "linux")]
    if app.env().appimage.is_none() {
        return; // deb and rpm own /usr/bin/lite-explorer.
    }
    let Ok(executable) = agent_executable(app.clone()) else {
        return;
    };
    #[cfg(target_os = "macos")]
    {
        let path = std::path::Path::new(&executable);
        if !path.ends_with("Contents/MacOS/liteexplorer")
            || path.starts_with("/Volumes")
            || path
                .components()
                .any(|part| part.as_os_str() == "AppTranslocation")
            || std::fs::read_link("/usr/local/bin/lite-explorer").is_ok_and(|target| target == path)
        {
            return;
        }
    }
    let Ok(config) = app.path().app_config_dir() else {
        return;
    };
    let marker = config.join("cli-installed");
    let previous = std::fs::read_to_string(&marker).unwrap_or_default();
    if previous == executable {
        return;
    }
    let result = std::process::Command::new("/bin/sh")
        .args([
            "-c",
            include_str!("../../installers/user-path.sh"),
            "lite-explorer",
        ])
        .arg(&executable)
        .arg(previous)
        .status();
    if result.is_ok_and(|status| status.success()) {
        let _ = std::fs::create_dir_all(config).and_then(|_| std::fs::write(marker, executable));
    } else {
        eprintln!("Lite Explorer could not set up the CLI. Use the full path from CLI & MCP.");
    }
}

const VERSION: &str = env!("CARGO_PKG_VERSION");
const USAGE: &str = "lite-explorer <command> --root <absolute-folder> [arguments]";
const COMMANDS: &[(&str, &str)] = &[
    (
        "list [folder] [--offset N]",
        "List entries. Pass nextOffset to fetch the next page.",
    ),
    (
        "info <path>",
        "Get kind, size in bytes and modification time.",
    ),
    (
        "search <query> [folder]",
        "Find names recursively by case-insensitive substring.",
    ),
    (
        "read <file>",
        "Read UTF-8 text. Check truncated before assuming the file is complete.",
    ),
    ("mcp", "Serve the same read-only tools over MCP stdio."),
];

fn help(json: bool) -> io::Result<()> {
    let mut out = io::stdout().lock();
    if json {
        return writeln!(
            out,
            "{}",
            json!({
                "name": "lite-explorer", "version": VERSION, "readOnly": true,
                "usage": USAGE,
                "output": "File commands emit JSON on stdout. Errors are JSON on stderr.",
                "paths": "Relative to root. Use -- before names beginning with a dash.",
                "commands": COMMANDS.iter().map(|(usage, description)| json!({
                    "usage": usage, "description": description
                })).collect::<Vec<_>>(),
                "limits": {"pageSize": PAGE_SIZE, "searchMatches": PAGE_SIZE, "searchEntries": SEARCH_LIMIT, "textBytes": TEXT_LIMIT},
                "exitCodes": {"0": "success", "1": "operation failed", "2": "invalid arguments"}
            })
        );
    }
    writeln!(
        out,
        "Lite Explorer {VERSION} — read-only local file access for agents\n"
    )?;
    writeln!(out, "Usage: {USAGE}")?;
    for (usage, description) in COMMANDS {
        writeln!(out, "  {usage:28} {description}")?;
    }
    writeln!(
        out,
        "  --help [--json]              Show this help or the JSON command reference.
  --version                    Show the version.

Use paths relative to the root. Use -- before names beginning with a dash.
File commands write JSON to stdout. Errors go to stderr (1 for failure, 2 for usage).
Example: lite-explorer search --root /path/to/project README"
    )
}

fn error(code: u8, message: impl std::fmt::Display) -> ExitCode {
    let _ = writeln!(io::stderr(), "{}", json!({"error": message.to_string()}));
    ExitCode::from(code)
}

pub fn run_cli(mut args: impl Iterator<Item = OsString>) -> ExitCode {
    let mut words = Vec::new();
    let mut root = None;
    let mut offset = None;
    let mut json = false;
    let mut flags = true;
    while let Some(arg) = args.next() {
        let Ok(arg) = arg.into_string() else {
            return error(2, "Expected a UTF-8 argument");
        };
        match arg.as_str() {
            "--" if flags => flags = false,
            "--root" if flags && root.is_none() => {
                let Some(path) = args.next().map(PathBuf::from).filter(|p| p.is_absolute()) else {
                    return error(2, "--root requires an absolute folder path");
                };
                root = Some(path);
            }
            "--offset" if flags && offset.is_none() => {
                let Some(n) = args.next().and_then(|s| s.to_str()?.parse::<usize>().ok()) else {
                    return error(2, "--offset requires a non-negative integer");
                };
                offset = Some(n);
            }
            "--json" if flags && !json => json = true,
            "-h" | "--help" | "-V" | "--version" if flags && words.is_empty() => words.push(arg),
            s if flags && s.starts_with('-') => {
                return error(2, format!("Unknown or repeated option {s}. See --help"))
            }
            _ => words.push(arg),
        }
    }

    let words = words.iter().map(String::as_str).collect::<Vec<_>>();
    let result = match words.as_slice() {
        ["help" | "--help" | "-h"] if root.is_none() && offset.is_none() => help(json),
        ["--version" | "-V"] if root.is_none() && offset.is_none() && !json => {
            writeln!(io::stdout(), "lite-explorer {VERSION}")
        }
        ["mcp"] if offset.is_none() && !json => {
            let Some(root) = root else {
                return error(2, "Usage: lite-explorer mcp --root <absolute-folder>");
            };
            return match crate::run_mcp(root) {
                Ok(()) => ExitCode::SUCCESS,
                Err(e) => error(1, e),
            };
        }
        _ => {
            let Some(root) = root else {
                return error(
                    2,
                    "Expected a command and --root <absolute-folder>. See --help",
                );
            };
            if offset.is_some() && words.first() != Some(&"list") {
                return error(2, "--offset is only valid for list");
            }
            let folder = || SharedFolder::open(&root);
            let value = match words.as_slice() {
                ["list", path @ ..] if path.len() <= 1 => folder()
                    .and_then(|f| f.list(path.first().unwrap_or(&"."), offset.unwrap_or_default())),
                ["info", path] => folder().and_then(|f| f.info(path)),
                ["read", path] => folder().and_then(|f| f.read(path)),
                ["search", query, path @ ..] if path.len() <= 1 && !query.trim().is_empty() => {
                    folder().and_then(|f| f.search(query, path.first().unwrap_or(&".")))
                }
                _ => return error(2, "Invalid command or arguments. See --help"),
            };
            value.and_then(|value| writeln!(io::stdout(), "{value}"))
        }
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => error(1, e),
    }
}
