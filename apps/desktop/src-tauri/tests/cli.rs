use serde_json::Value;
use std::{fs, process::Command};

fn cli(args: &[&str], code: i32) -> Value {
    let output = Command::new(env!("CARGO_BIN_EXE_liteexplorer"))
        .args(args)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(code), "{args:?}: {output:?}");
    let (json, empty) = if code == 0 {
        (output.stdout, output.stderr)
    } else {
        (output.stderr, output.stdout)
    };
    assert!(empty.is_empty(), "{empty:?}");
    let value: Value = serde_json::from_slice(&json).unwrap();
    if code != 0 {
        assert!(value["error"].is_string());
    }
    value
}

#[test]
fn discovers_commands_and_rejects_invalid_calls_without_opening_a_window() {
    let help = cli(&["--help", "--json"], 0);
    assert_eq!(help["name"], "lite-explorer");
    assert_eq!(help["readOnly"], true);
    assert_eq!(help["version"], env!("CARGO_PKG_VERSION"));
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().to_str().unwrap();
    cli(&["list"], 2);
    cli(&["mcp", "--root", "."], 2);
    cli(&["list", "--root", root, "--offset", "-1"], 2);
    cli(&["read", "--root", root, "--root", root], 2);
    cli(&["search", "--root", root, " "], 2);
    cli(&["delete", "--root", root, "file"], 2);
}

#[test]
fn file_commands_return_relative_json_and_enforce_the_root() {
    let workspace = tempfile::tempdir().unwrap();
    let shared = workspace.path().join("shared folder");
    let root = shared.to_str().unwrap();
    fs::create_dir_all(shared.join("docs")).unwrap();
    fs::write(shared.join("docs/notes.txt"), "Hola\n").unwrap();
    fs::write(workspace.path().join("private"), "secret").unwrap();
    fs::write(shared.join("--help"), "literal").unwrap();
    let list = cli(&["list", "--root", root, "docs"], 0);
    let path = list["entries"][0]["path"].as_str().unwrap();
    assert_eq!(
        std::path::Path::new(path),
        std::path::Path::new("docs/notes.txt")
    );
    assert_eq!(cli(&["info", path, "--root", root], 0)["size"], 5);
    assert_eq!(
        cli(&["--root", root, "search", "NOT", "docs"], 0)["matches"][0]["path"],
        path
    );
    assert_eq!(cli(&["read", "--root", root, path], 0)["text"], "Hola\n");
    assert_eq!(
        cli(&["read", "--root", root, "--", "--help"], 0)["text"],
        "literal"
    );
    cli(&["read", "--root", root, "../private"], 1);
    cli(&["list", "--root", root, root], 1);
    cli(&["read", "--root", root, "docs"], 1);
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(workspace.path(), shared.join("outside")).unwrap();
        cli(&["read", "--root", root, "outside/private"], 1);
        cli(&["search", "--root", root, "private", "outside"], 1);
    }
}

#[test]
fn pages_lists_and_truncates_on_a_utf8_boundary() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().to_str().unwrap();
    for n in 0..200 {
        fs::write(dir.path().join(n.to_string()), []).unwrap();
    }
    let text = "a".repeat(65535);
    fs::write(dir.path().join("large"), format!("{text}é")).unwrap();
    let list = cli(&["list", "--root", root], 0);
    assert_eq!(list["entries"].as_array().unwrap().len(), 200);
    assert_eq!(list["nextOffset"], 200);
    let page = cli(&["list", "--root", root, "--offset", "200"], 0);
    assert_eq!(page["entries"][0]["path"], "large");
    assert!(page["nextOffset"].is_null());
    let file = cli(&["read", "--root", root, "large"], 0);
    assert_eq!(file["truncated"], true);
    assert_eq!(file["text"], text);
}

#[cfg(unix)]
#[test]
fn per_user_install_preserves_profiles_and_existing_commands() {
    let home = tempfile::tempdir().unwrap();
    let profile = home.path().join(".bashrc");
    fs::write(&profile, "# existing").unwrap();
    let mut install = Command::new("/bin/sh");
    install
        .env_clear()
        .env("HOME", home.path())
        .env("SHELL", "/bin/bash")
        .env("PATH", "/usr/bin:/bin")
        .args([
            "installers/user-path.sh",
            env!("CARGO_BIN_EXE_liteexplorer"),
        ]);
    assert!(install.status().unwrap().success());
    assert!(install.status().unwrap().success());
    let contents = fs::read_to_string(profile).unwrap();
    assert!(contents.starts_with("# existing\n"));
    assert_eq!(contents.matches("# Lite Explorer").count(), 1);
    let output = Command::new("/bin/sh")
        .env_clear()
        .env("HOME", home.path())
        .env("PATH", "/usr/bin:/bin")
        .args(["-c", ". \"$HOME/.bashrc\" && lite-explorer --help --json"])
        .output()
        .unwrap();
    assert!(output.status.success());
    assert_eq!(
        serde_json::from_slice::<Value>(&output.stdout).unwrap()["name"],
        "lite-explorer"
    );
    let link = home.path().join(".local/bin/lite-explorer");
    fs::remove_file(&link).unwrap();
    fs::write(&link, "existing").unwrap();
    assert!(!install.status().unwrap().success());
    assert_eq!(fs::read_to_string(link).unwrap(), "existing");
}

#[cfg(target_os = "macos")]
#[test]
fn mac_package_installs_once_for_the_target_volume() {
    let volume = tempfile::tempdir().unwrap();
    let bin = volume.path().join("usr/local/bin/lite-explorer");
    for _ in 0..2 {
        assert!(Command::new("installers/macos/postinstall")
            .args(["package", "/Applications"])
            .arg(volume.path())
            .status()
            .unwrap()
            .success());
        assert_eq!(
            fs::read_link(&bin).unwrap(),
            std::path::Path::new("/Applications/liteexplorer.app/Contents/MacOS/liteexplorer")
        );
    }
}
