use std::{
    io::{self, Read},
    path::{Component, Path, PathBuf},
    sync::Arc,
};

use cap_std::{ambient_authority, fs::Dir};
use rmcp::{
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{CallToolResult, ContentBlock, Implementation, ServerCapabilities, ServerConfig},
    schemars::{self, JsonSchema},
    tool, tool_handler, tool_router, ServerHandler, ServiceExt,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::explorer::local_path::validate_directory;

const PAGE_SIZE: usize = 200;
const SEARCH_LIMIT: usize = 20_000;
const TEXT_LIMIT: u64 = 64 * 1024;

#[derive(Deserialize, JsonSchema)]
struct ListArgs {
    /// A folder relative to the shared root. Defaults to the root.
    path: Option<String>,
    /// Offset returned by the previous page.
    offset: Option<usize>,
}

#[derive(Deserialize, JsonSchema)]
struct ItemArgs {
    /// A path relative to the shared folder.
    path: String,
}

#[derive(Deserialize, JsonSchema)]
struct SearchArgs {
    /// A case-insensitive substring of the file or folder name.
    query: String,
    /// Search within this relative folder, or the entire shared folder if omitted.
    path: Option<String>,
}

struct ExplorerServer {
    directory: Arc<Dir>,
    root: PathBuf,
    tool_router: ToolRouter<Self>,
}

#[tool_router]
impl ExplorerServer {
    #[tool(
        description = "List the contents of a shared folder. Results are relative to the shared root.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn list_directory(&self, Parameters(args): Parameters<ListArgs>) -> CallToolResult {
        self.access(move |dir| {
            let path = relative(args.path.as_deref().unwrap_or("."))?;
            let offset = args.offset.unwrap_or_default();
            let mut entries = dir.read_dir(&path)?.collect::<io::Result<Vec<_>>>()?;
            entries.sort_unstable_by_key(|entry| entry.file_name());
            let more = entries.len().saturating_sub(offset) > PAGE_SIZE;
            let entries = entries.into_iter().skip(offset).take(PAGE_SIZE).map(|entry| {
                let item = path.join(entry.file_name());
                let kind = entry.file_type().map(|value| entry_kind(value.is_dir(), value.is_symlink())).unwrap_or("unknown");
                json!({"name": entry.file_name().to_string_lossy(), "path": display_path(&item), "kind": kind})
            }).collect::<Vec<_>>();
            Ok(json!({"entries": entries, "nextOffset": more.then(|| offset + PAGE_SIZE)}))
        }).await
    }

    #[tool(
        description = "Get the type, size and modification time of a shared item.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn file_info(&self, Parameters(args): Parameters<ItemArgs>) -> CallToolResult {
        self.access(move |dir| {
            let path = relative(&args.path)?;
            let meta = dir.symlink_metadata(&path)?;
            Ok(json!({
                "path": display_path(&path),
                "kind": entry_kind(meta.is_dir(), meta.is_symlink()),
                "size": meta.is_file().then(|| meta.len()),
                "modifiedUnixSeconds": meta.modified().ok().and_then(|time| time.into_std().duration_since(std::time::UNIX_EPOCH).ok()).map(|duration| duration.as_secs()),
            }))
        }).await
    }

    #[tool(
        description = "Search shared files and folders by name. Does not follow directory symlinks.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn search_files(&self, Parameters(args): Parameters<SearchArgs>) -> CallToolResult {
        self.access(move |dir| {
            let path = relative(args.path.as_deref().unwrap_or("."))?;
            let query = args.query.trim().to_lowercase();
            if query.is_empty() {
                return Err(io::Error::new(io::ErrorKind::InvalidInput, "Enter a name to search for"));
            }
            let mut matches = Vec::new();
            let mut pending = vec![path];
            let mut visited = 0;
            while let Some(folder) = pending.pop() {
                for entry in dir.read_dir(&folder)?.filter_map(Result::ok) {
                    visited += 1;
                    let path = entry.file_name();
                    let child = folder.join(&path);
                    let kind = entry.file_type()?;
                    if path.to_string_lossy().to_lowercase().contains(&query) {
                        matches.push(json!({"path": display_path(&child), "kind": entry_kind(kind.is_dir(), kind.is_symlink())}));
                    }
                    if visited >= SEARCH_LIMIT || matches.len() >= PAGE_SIZE {
                        return Ok(json!({"matches": matches, "truncated": true}));
                    }
                    if kind.is_dir() { pending.push(child); }
                }
            }
            Ok(json!({"matches": matches, "truncated": false}))
        }).await
    }

    #[tool(
        description = "Read up to 64 KiB of a shared UTF-8 text file.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn read_text_file(&self, Parameters(args): Parameters<ItemArgs>) -> CallToolResult {
        self.access(move |dir| {
            let path = relative(&args.path)?;
            if !dir.metadata(&path)?.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "Expected a regular file",
                ));
            }
            let mut options = cap_std::fs::OpenOptions::new();
            options.read(true);
            #[cfg(unix)]
            {
                use cap_std::fs::OpenOptionsExt;
                options.custom_flags(libc::O_NONBLOCK);
            }
            let file = dir.open_with(&path, &options)?;
            if !file.metadata()?.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "Expected a regular file",
                ));
            }
            let mut bytes = Vec::new();
            file.take(TEXT_LIMIT + 1).read_to_end(&mut bytes)?;
            let truncated = bytes.len() as u64 > TEXT_LIMIT;
            bytes.truncate(TEXT_LIMIT as usize);
            let contents = match std::str::from_utf8(&bytes) {
                Ok(contents) => contents,
                Err(error) if truncated && error.error_len().is_none() => {
                    std::str::from_utf8(&bytes[..error.valid_up_to()]).unwrap()
                }
                Err(error) => return Err(io::Error::new(io::ErrorKind::InvalidData, error)),
            };
            Ok(json!({"path": display_path(&path), "text": contents, "truncated": truncated}))
        })
        .await
    }
}

impl ExplorerServer {
    async fn access(
        &self,
        operation: impl FnOnce(&Dir) -> io::Result<Value> + Send + 'static,
    ) -> CallToolResult {
        let directory = self.directory.clone();
        let result = tokio::task::spawn_blocking(move || operation(&directory)).await;
        match result {
            Ok(Ok(value)) => CallToolResult::structured(value),
            Ok(Err(error)) => CallToolResult::error(vec![ContentBlock::text(error.to_string())]),
            Err(error) => CallToolResult::error(vec![ContentBlock::text(error.to_string())]),
        }
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for ExplorerServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new(
                "lite-explorer",
                env!("CARGO_PKG_VERSION"),
            ))
            .with_instructions(format!(
                "Read-only file access. All tool paths are relative to {}.",
                self.root.display()
            ))
    }
}

fn entry_kind(directory: bool, symlink: bool) -> &'static str {
    if symlink {
        "symlink"
    } else if directory {
        "folder"
    } else {
        "file"
    }
}

fn relative(path: &str) -> io::Result<PathBuf> {
    let path = Path::new(path);
    if path
        .components()
        .any(|part| !matches!(part, Component::Normal(_) | Component::CurDir))
    {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Use a path within the shared folder",
        ));
    }
    Ok(if path.as_os_str().is_empty() {
        PathBuf::from(".")
    } else {
        path.to_path_buf()
    })
}

fn display_path(path: &Path) -> String {
    path.strip_prefix(".")
        .ok()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(path)
        .to_string_lossy()
        .into_owned()
}

#[tauri::command]
pub fn mcp_executable() -> Result<String, String> {
    std::env::current_exe()
        .map_err(|error| error.to_string())?
        .into_os_string()
        .into_string()
        .map_err(|_| "The executable path is not valid Unicode".into())
}

pub async fn serve(root: PathBuf) -> Result<(), Box<dyn std::error::Error>> {
    let root = validate_directory(&root)?;
    let directory = Dir::open_ambient_dir(&root, ambient_authority())?;
    let server = ExplorerServer {
        directory: Arc::new(directory),
        root,
        tool_router: ExplorerServer::tool_router(),
    };
    server
        .serve(rmcp::transport::stdio())
        .await?
        .waiting()
        .await?;
    Ok(())
}
