use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    process::{Child, Command, Stdio},
    sync::mpsc,
    time::Duration,
};

struct Server(Child);

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn lists_and_reads_shared_files_over_stdio() {
    let workspace = tempfile::tempdir().unwrap();
    let shared = workspace.path().join("shared folder");
    fs::create_dir(&shared).unwrap();
    fs::write(shared.join("notes.txt"), "Hola, mundo").unwrap();
    fs::write(workspace.path().join("outside.txt"), "outside").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(
        workspace.path().join("outside.txt"),
        shared.join("link.txt"),
    )
    .unwrap();

    let mut process = Server(
        Command::new(env!("CARGO_BIN_EXE_liteexplorer"))
            .args(["mcp", "--root"])
            .arg(&shared)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let stdout = process.0.stdout.take().unwrap();
    let (lines, replies) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if lines.send(line).is_err() {
                break;
            }
        }
    });
    let mut input = process.0.stdin.take().unwrap();
    let mut request = |id, method, params| -> Value {
        let mut message = json!({"jsonrpc": "2.0", "method": method, "params": params});
        if let Some(id) = id {
            message["id"] = json!(id);
        }
        writeln!(input, "{message}").unwrap();
        input.flush().unwrap();
        if id.is_none() {
            return Value::Null;
        }
        let raw = replies
            .recv_timeout(Duration::from_secs(10))
            .expect("server response");
        let response: Value = serde_json::from_str(&raw).expect("only MCP messages on stdout");
        assert_eq!(response["id"], json!(id));
        assert!(response.get("error").is_none(), "{response}");
        response["result"].clone()
    };

    let init = request(
        Some(1),
        "initialize",
        json!({
            "protocolVersion": "2025-11-25", "capabilities": {},
            "clientInfo": {"name": "test", "version": "1"}
        }),
    );
    assert_eq!(init["serverInfo"]["name"], "lite-explorer");
    request(None, "notifications/initialized", json!({}));

    let tools = request(Some(2), "tools/list", json!({}));
    assert_eq!(tools["tools"].as_array().unwrap().len(), 4);
    let list = request(
        Some(3),
        "tools/call",
        json!({"name": "list_directory", "arguments": {}}),
    );
    assert!(list["structuredContent"]["entries"]
        .as_array()
        .unwrap()
        .iter()
        .any(|entry| entry["path"] == "notes.txt"));
    let file_info = request(
        Some(4),
        "tools/call",
        json!({"name": "file_info", "arguments": {"path": "notes.txt"}}),
    );
    assert_eq!(file_info["structuredContent"]["size"], 11);
    let search = request(
        Some(5),
        "tools/call",
        json!({"name": "search_files", "arguments": {"query": "NOTES"}}),
    );
    assert_eq!(
        search["structuredContent"]["matches"][0]["path"],
        "notes.txt"
    );
    let text = request(
        Some(6),
        "tools/call",
        json!({"name": "read_text_file", "arguments": {"path": "notes.txt"}}),
    );
    assert_eq!(text["structuredContent"]["text"], "Hola, mundo");

    let escaped = request(
        Some(7),
        "tools/call",
        json!({"name": "read_text_file", "arguments": {"path": "../outside.txt"}}),
    );
    assert_eq!(escaped["isError"], true);
    #[cfg(unix)]
    {
        let link = request(
            Some(8),
            "tools/call",
            json!({"name": "read_text_file", "arguments": {"path": "link.txt"}}),
        );
        assert_eq!(link["isError"], true);
    }
}
