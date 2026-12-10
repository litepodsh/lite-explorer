//! Serves rendered HTML previews over a custom `htmlpreview://` protocol.
//!
//! A `srcdoc` frame inherits the app's Content Security Policy, which blocks every
//! remote image, stylesheet and font. Serving the page from its own scheme lets each
//! response carry its own policy: remote content stays blocked unless the user
//! trusted the file or its folder. Scripts never run, and the frame is sandboxed too.
//!
//! Relative references (`img/logo.png`, `style.css`) resolve to the file's folder,
//! so local pages render with their own assets.

use std::{
    collections::VecDeque,
    path::{Component, Path, PathBuf},
    sync::Mutex,
};

use tauri::{
    http::{header, HeaderValue, Response, StatusCode},
    Runtime, State,
};

use super::media::{error_response, read_local};

/// Previews kept alive at once. Each zoom step or file change registers a new one,
/// so older pages are dropped instead of piling up.
const KEPT_DOCUMENTS: usize = 16;

/// Sources the preview itself may load from, in the form each platform uses.
const OWN_SOURCES: &str = "htmlpreview: http://htmlpreview.localhost";

struct HtmlDocument {
    token: String,
    /// File name in the URL; relative references resolve next to it.
    name: String,
    html: String,
    /// Folder that relative references read from. `None` for remote files.
    root: Option<PathBuf>,
    trusted: bool,
}

/// Recently registered previews, newest last.
#[derive(Default)]
pub struct HtmlPreviews {
    documents: Mutex<VecDeque<HtmlDocument>>,
}

/// What a request for `<token>/<inner>` should answer with.
enum Served {
    Document { html: String, trusted: bool },
    Asset(PathBuf),
}

impl HtmlPreviews {
    fn register(&self, document: HtmlDocument) {
        let mut documents = self.documents.lock().unwrap();
        documents.push_back(document);
        while documents.len() > KEPT_DOCUMENTS {
            documents.pop_front();
        }
    }

    fn resolve(&self, token: &str, inner: &str) -> Option<Served> {
        let documents = self.documents.lock().unwrap();
        let document = documents.iter().find(|document| document.token == token)?;
        if inner.is_empty() || inner == document.name {
            return Some(Served::Document {
                html: document.html.clone(),
                trusted: document.trusted,
            });
        }
        asset_path(document.root.as_deref()?, inner).map(Served::Asset)
    }
}

/// Resolves `inner` inside `root`, refusing anything that would leave the folder.
fn asset_path(root: &Path, inner: &str) -> Option<PathBuf> {
    let relative = Path::new(inner);
    if relative
        .components()
        .any(|component| !matches!(component, Component::Normal(_)))
    {
        return None;
    }
    let root = root.canonicalize().ok()?;
    let path = root.join(relative).canonicalize().ok()?;
    path.starts_with(&root).then_some(path)
}

/// The policy for a preview page. Remote sources are only allowed when trusted.
fn content_security_policy(trusted: bool) -> String {
    let remote = if trusted { " https: http:" } else { "" };
    let base = if trusted { "*" } else { "'none'" };
    format!(
        "default-src 'none'; \
         img-src {OWN_SOURCES} data: blob:{remote}; \
         media-src {OWN_SOURCES} data: blob:{remote}; \
         style-src {OWN_SOURCES} 'unsafe-inline'{remote}; \
         font-src {OWN_SOURCES} data:{remote}; \
         base-uri {base}; \
         form-action 'none'"
    )
}

/// Text formats the media MIME table does not know, which pages commonly link.
fn text_mime(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match extension.as_str() {
        "css" => "text/css; charset=utf-8",
        "html" | "htm" | "xhtml" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "txt" => "text/plain; charset=utf-8",
        "xml" => "application/xml",
        _ => return None,
    })
}

/// Percent-encodes a file name for use as a single URL path segment.
fn encode_segment(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn preview_url(token: &str, name: &str) -> String {
    let name = encode_segment(name);
    #[cfg(windows)]
    {
        format!("http://htmlpreview.localhost/{token}/{name}")
    }
    #[cfg(not(windows))]
    {
        format!("htmlpreview://localhost/{token}/{name}")
    }
}

fn file_name(path: &str) -> String {
    let name = path
        .rsplit(['/', '\\'])
        .find(|part| !part.is_empty())
        .unwrap_or("index.html");
    name.to_string()
}

/// Registers `html` (the preview content of `path`) and returns the URL to frame.
/// Local files get their folder as the root for relative references.
#[tauri::command]
pub fn html_preview_url(
    previews: State<'_, HtmlPreviews>,
    path: String,
    html: String,
    trusted: bool,
) -> String {
    let local = !crate::network::servers::is_server_path(&path)
        && !crate::remote::is_remote_path(&path);
    let root = local
        .then(|| Path::new(&path).parent().map(Path::to_path_buf))
        .flatten();
    let token = uuid::Uuid::new_v4().to_string();
    let name = file_name(&path);
    let url = preview_url(&token, &name);
    previews.register(HtmlDocument {
        token,
        name,
        html,
        root,
        trusted,
    });
    url
}

fn document_response(html: String, trusted: bool) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::OK)
        .header(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/html; charset=utf-8"),
        )
        .header(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_str(&content_security_policy(trusted)).unwrap(),
        )
        .header(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))
        .body(html.into_bytes())
        .unwrap()
}

/// Registers the `htmlpreview` scheme on the app builder. Wired up in `run`.
pub fn register<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder.register_asynchronous_uri_scheme_protocol("htmlpreview", |ctx, request, responder| {
        let app = ctx.app_handle().clone();
        let path = request.uri().path().trim_start_matches('/').to_string();
        let (token, inner) = match path.split_once('/') {
            Some((token, inner)) => (token.to_string(), super::media::decode_percent(inner)),
            None => (path, String::new()),
        };
        let range = request
            .headers()
            .get(header::RANGE)
            .and_then(|value| value.to_str().ok())
            .map(str::to_string);
        tauri::async_runtime::spawn(async move {
            let served = {
                use tauri::Manager;
                app.state::<HtmlPreviews>().resolve(&token, &inner)
            };
            let response = match served {
                Some(Served::Document { html, trusted }) => document_response(html, trusted),
                Some(Served::Asset(path)) => {
                    let mut response = read_local(&path, range).await;
                    if let Some(mime) = text_mime(&path) {
                        response
                            .headers_mut()
                            .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
                    }
                    response
                }
                None => error_response(StatusCode::NOT_FOUND, "Not found"),
            };
            // Same reason as `media`: WebKit must be answered on the main thread.
            let _ = app.run_on_main_thread(move || responder.respond(response));
        });
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn previews_with(root: Option<PathBuf>, trusted: bool) -> HtmlPreviews {
        let previews = HtmlPreviews::default();
        previews.register(HtmlDocument {
            token: "t".into(),
            name: "page.html".into(),
            html: "<p>hi</p>".into(),
            root,
            trusted,
        });
        previews
    }

    #[test]
    fn untrusted_policy_blocks_remote_sources() {
        let policy = content_security_policy(false);
        assert!(!policy.contains("https:"));
        assert!(policy.contains("default-src 'none'"));
        assert!(policy.contains("base-uri 'none'"));
    }

    #[test]
    fn trusted_policy_allows_remote_images_styles_and_fonts() {
        let policy = content_security_policy(true);
        for directive in ["img-src", "style-src", "font-src", "media-src"] {
            let rule = policy
                .split(';')
                .find(|rule| rule.trim().starts_with(directive))
                .unwrap();
            assert!(rule.contains("https:"), "{directive} should allow https");
        }
        assert!(!policy.contains("script-src"));
    }

    #[test]
    fn serves_the_document_by_name_or_bare_token() {
        let previews = previews_with(None, true);
        assert!(matches!(
            previews.resolve("t", "page.html"),
            Some(Served::Document { trusted: true, .. })
        ));
        assert!(matches!(previews.resolve("t", ""), Some(Served::Document { .. })));
        assert!(previews.resolve("missing", "page.html").is_none());
    }

    #[test]
    fn assets_stay_inside_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("site");
        std::fs::create_dir_all(root.join("img")).unwrap();
        std::fs::write(root.join("img/logo.png"), b"png").unwrap();
        std::fs::write(dir.path().join("secret.txt"), b"no").unwrap();
        let previews = previews_with(Some(root.clone()), false);

        let Some(Served::Asset(path)) = previews.resolve("t", "img/logo.png") else {
            panic!("expected the asset");
        };
        assert!(path.ends_with("img/logo.png"));
        assert!(previews.resolve("t", "../secret.txt").is_none());
        assert!(previews.resolve("t", "/etc/passwd").is_none());
        assert!(previews.resolve("t", "img/missing.png").is_none());
    }

    #[test]
    fn remote_documents_have_no_assets() {
        let previews = previews_with(None, true);
        assert!(previews.resolve("t", "img/logo.png").is_none());
    }

    #[test]
    fn keeps_only_recent_documents() {
        let previews = HtmlPreviews::default();
        for index in 0..KEPT_DOCUMENTS + 2 {
            previews.register(HtmlDocument {
                token: index.to_string(),
                name: "a.html".into(),
                html: String::new(),
                root: None,
                trusted: false,
            });
        }
        assert!(previews.resolve("0", "").is_none());
        assert!(previews.resolve(&(KEPT_DOCUMENTS + 1).to_string(), "").is_some());
    }

    #[test]
    fn url_encodes_the_file_name() {
        assert!(preview_url("t", "my page#1.html").ends_with("/t/my%20page%231.html"));
        assert_eq!(file_name("/a/b/index.htm"), "index.htm");
        assert_eq!(file_name("C:\\site\\home.html"), "home.html");
    }
}
