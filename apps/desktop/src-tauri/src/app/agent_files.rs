use std::{
    io::{self, Read},
    path::{Component, Path, PathBuf},
};

use cap_std::{ambient_authority, fs::Dir};
use serde_json::{json, Value};

use crate::explorer::local_path::validate_directory;

pub(super) const PAGE_SIZE: usize = 200;
pub(super) const SEARCH_LIMIT: usize = 20_000;
pub(super) const TEXT_LIMIT: u64 = 64 * 1024;

pub(super) struct SharedFolder {
    pub root: PathBuf,
    dir: Dir,
}

impl SharedFolder {
    pub fn open(path: &Path) -> io::Result<Self> {
        let root = validate_directory(path).map_err(io::Error::other)?;
        let dir = Dir::open_ambient_dir(&root, ambient_authority())?;
        Ok(Self { root, dir })
    }

    pub fn list(&self, path: &str, offset: usize) -> io::Result<Value> {
        let path = relative(path)?;
        let mut entries = self.dir.read_dir(&path)?.collect::<io::Result<Vec<_>>>()?;
        entries.sort_unstable_by_key(|entry| entry.file_name());
        let more = entries.len().saturating_sub(offset) > PAGE_SIZE;
        let entries = entries
            .into_iter()
            .skip(offset)
            .take(PAGE_SIZE)
            .map(|entry| {
                let item = path.join(entry.file_name());
                let kind = entry
                    .file_type()
                    .map(|value| entry_kind(value.is_dir(), value.is_symlink()))
                    .unwrap_or("unknown");
                json!({
                    "name": entry.file_name().to_string_lossy(),
                    "path": display_path(&item),
                    "kind": kind
                })
            })
            .collect::<Vec<_>>();
        Ok(json!({"entries": entries, "nextOffset": more.then(|| offset + PAGE_SIZE)}))
    }

    pub fn info(&self, path: &str) -> io::Result<Value> {
        let path = relative(path)?;
        let meta = self.dir.symlink_metadata(&path)?;
        let modified = meta
            .modified()
            .ok()
            .and_then(|time| time.into_std().duration_since(std::time::UNIX_EPOCH).ok());
        Ok(json!({
            "path": display_path(&path),
            "kind": entry_kind(meta.is_dir(), meta.is_symlink()),
            "size": meta.is_file().then(|| meta.len()),
            "modifiedUnixSeconds": modified.map(|duration| duration.as_secs()),
        }))
    }

    pub fn search(&self, query: &str, path: &str) -> io::Result<Value> {
        let path = relative(path)?;
        let query = query.trim().to_lowercase();
        if query.is_empty() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Enter a name to search for",
            ));
        }
        let mut matches = Vec::new();
        let mut pending = vec![path];
        let mut visited = 0;
        while let Some(folder) = pending.pop() {
            for entry in self.dir.read_dir(&folder)?.filter_map(Result::ok) {
                visited += 1;
                let path = entry.file_name();
                let child = folder.join(&path);
                let kind = entry.file_type()?;
                if path.to_string_lossy().to_lowercase().contains(&query) {
                    matches.push(json!({
                        "path": display_path(&child),
                        "kind": entry_kind(kind.is_dir(), kind.is_symlink())
                    }));
                }
                if visited >= SEARCH_LIMIT || matches.len() >= PAGE_SIZE {
                    return Ok(json!({"matches": matches, "truncated": true}));
                }
                if kind.is_dir() {
                    pending.push(child);
                }
            }
        }
        Ok(json!({"matches": matches, "truncated": false}))
    }

    pub fn read(&self, path: &str) -> io::Result<Value> {
        let path = relative(path)?;
        if !self.dir.metadata(&path)?.is_file() {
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
        let file = self.dir.open_with(&path, &options)?;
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
