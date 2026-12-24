use std::{io, path::PathBuf, sync::Arc};

use rmcp::{
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{CallToolResult, ContentBlock, Implementation, ServerCapabilities, ServerConfig},
    schemars::{self, JsonSchema},
    tool, tool_handler, tool_router, ServerHandler, ServiceExt,
};
use serde::Deserialize;
use serde_json::Value;

use super::agent_files::SharedFolder;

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
    directory: Arc<SharedFolder>,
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
            dir.list(
                args.path.as_deref().unwrap_or("."),
                args.offset.unwrap_or_default(),
            )
        })
        .await
    }

    #[tool(
        description = "Get the type, size and modification time of a shared item.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn file_info(&self, Parameters(args): Parameters<ItemArgs>) -> CallToolResult {
        self.access(move |dir| dir.info(&args.path)).await
    }

    #[tool(
        description = "Search shared files and folders by name. Does not follow directory symlinks.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn search_files(&self, Parameters(args): Parameters<SearchArgs>) -> CallToolResult {
        self.access(move |dir| dir.search(&args.query, args.path.as_deref().unwrap_or(".")))
            .await
    }

    #[tool(
        description = "Read up to 64 KiB of a shared UTF-8 text file.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn read_text_file(&self, Parameters(args): Parameters<ItemArgs>) -> CallToolResult {
        self.access(move |dir| dir.read(&args.path)).await
    }
}

impl ExplorerServer {
    async fn access(
        &self,
        operation: impl FnOnce(&SharedFolder) -> io::Result<Value> + Send + 'static,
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
                self.directory.root.display()
            ))
    }
}

pub async fn serve(root: PathBuf) -> Result<(), Box<dyn std::error::Error>> {
    let server = ExplorerServer {
        directory: Arc::new(SharedFolder::open(&root)?),
        tool_router: ExplorerServer::tool_router(),
    };
    server
        .serve(rmcp::transport::stdio())
        .await?
        .waiting()
        .await?;
    Ok(())
}
