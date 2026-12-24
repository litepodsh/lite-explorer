mod app;
mod explorer;
mod media;
mod network;
mod preview;
mod remote;
mod search;
mod system;

pub use app::cli::run_cli;
pub(crate) use app::db::Database;
pub(crate) use explorer::entries::{epoch_millis, single_entry, unique_name, DirectoryEntry};
pub(crate) use explorer::paths::{now_secs, Location};
pub(crate) use preview::{
    apply_text_extension_kind, classify_preview_bytes, image_mime, media_mime, media_preview_kind,
    FilePreview, PreviewKind, PREVIEW_MAX_BYTES,
};

use app::db::{open_database, SystemLocationsSynced};
use app::swipe_nav;
use app::window::{paint_black, restore_window_state, save_window_state};
#[cfg(target_os = "macos")]
use app::window::{set_webview_background, unlock_webview_frame_rate};
use system::folder_usage::FolderScans;
use tauri::{Manager, WindowEvent};

pub fn run_mcp(root: std::path::PathBuf) -> Result<(), Box<dyn std::error::Error>> {
    tauri::async_runtime::block_on(app::mcp::serve(root))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let analytics = app::analytics::Analytics::load();
    let sentry_client = app::analytics::init_sentry(analytics.gate(), &analytics.install_id());
    app::analytics::init_minidump(&sentry_client, analytics.enabled());
    app::analytics::install_panic_context();
    app::analytics::init_tracing();
    app::analytics::capture_first_run(analytics.prefs().welcome_seen);
    let builder = media::html_preview::register(media::register(tauri::Builder::default()))
        .plugin(tauri_plugin_sentry::init(&sentry_client))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_drag::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    let builder = match app::analytics::aptabase_plugin() {
        Some(plugin) => builder.plugin(plugin),
        None => builder,
    };
    builder
        .setup(|app| {
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            app::cli::install_user_cli(app.handle());
            if let Some(window) = app.get_webview_window("main") {
                restore_window_state(&window);
                paint_black(&window);
                let window = window.clone();
                window.clone().on_window_event(move |event| {
                    if matches!(event, WindowEvent::CloseRequested { .. }) {
                        save_window_state(&window);
                    }
                    if matches!(event, WindowEvent::Destroyed) {
                        window.state::<app::terminal::TerminalSessions>().close_all();
                    }
                });
            }
            app.manage(analytics);
            app::analytics::track_launch(app.handle());
            app.manage(media::MediaRegistry::default());
            app.manage(media::html_preview::HtmlPreviews::default());
            app.manage(media::viewer::ViewerTarget::default());
            app.manage(search::ContentCache::default());
            let database = tauri::async_runtime::block_on(open_database(app.handle()))?;
            app.manage(Database(database.clone()));
            app.manage(SystemLocationsSynced::default());
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                handle
                    .state::<SystemLocationsSynced>()
                    .ensure(&database)
                    .await;
            });
            app.manage(remote::RemoteClients::default());
            app.manage(network::Mounts::default());
            app.manage(network::discovery::Discovery::default());
            app.manage(network::servers::Sessions::default());
            app.manage(remote::transfer::TransferRegistry::default());
            app.manage(FolderScans(std::sync::Mutex::new(
                std::collections::HashSet::new(),
            )));
            app.manage(swipe_nav::SwipeState::default());
            app.manage(app::terminal::TerminalSessions::default());
            app.manage(explorer::watch::FolderWatchers::default());
            let menu = app::menu::build(app.handle())?;
            app.manage(app::menu::AppMenu(menu.clone()));
            #[cfg(target_os = "macos")]
            app.set_menu(menu)?;
            #[cfg(target_os = "macos")]
            for window in app.webview_windows().values() {
                unlock_webview_frame_rate(window);
                set_webview_background(window);
            }
            swipe_nav::init(app.handle());
            Ok(())
        })
        .on_menu_event(|app, event| app::menu::handle(app, event.id().as_ref()))
        .invoke_handler(app::analytics::with_usage_events(tauri::generate_handler![
            app::general::os_detection,
            app::general::is_hyprland,
            app::cli::agent_executable,
            app::terminal::terminal_start,
            app::terminal::terminal_output_ready,
            app::terminal::terminal_write,
            app::terminal::terminal_resize,
            app::terminal::terminal_close,
            app::analytics::analytics_prefs,
            app::analytics::save_analytics,
            app::analytics::track_event,
            app::icons::file_icons,
            app::download_progress::read_download_progress,
            explorer::watch::watch_directory,
            explorer::watch::unwatch_directory,
            app::menu::set_show_hidden_files,
            app::menu::set_show_fps,
            app::menu::set_prototype_switcher,
            app::menu::open_settings,
            explorer::paths::locations,
            explorer::paths::refresh_locations,
            remote::test_remote_location,
            remote::add_remote_location,
            remote::connect_google_drive,
            remote::remove_remote_location,
            network::test_network_location,
            network::add_network_location,
            network::update_network_location,
            network::remove_network_location,
            network::network_location,
            network::connect_network_location,
            network::disconnect_network_location,
            network::network_connections,
            network::mount_network_share,
            network::trust_network_host,
            network::discovery::scan_smb_servers,
            network::discovery::stop_network_scan,
            network::discovery::open_local_network_settings,
            network::servers::ssh_config::ssh_config_hosts,
            remote::download_remote_file,
            remote::write::delete_remote_items,
            remote::write::upload_remote_files,
            remote::write::download_remote_items,
            remote::transfer::cancel_transfer,
            explorer::archive::create_archive,
            explorer::archive::detect_7z,
            explorer::archive::extract_archive,
            explorer::archive::list_archive,
            explorer::archive::plan_extraction,
            explorer::convert::convert_capabilities,
            explorer::convert::convert_image_info,
            explorer::convert::convert_images,
            explorer::convert::estimate_convert,
            explorer::convert::preview_convert,
            explorer::rename::rename_batch,
            explorer::rename::rename_plan,
            explorer::transcode::ffmpeg_download,
            explorer::transcode::ffmpeg_status,
            explorer::transcode::media_probe,
            explorer::transcode::transcode_estimate,
            explorer::transcode::transcode_frame,
            explorer::transcode::transcode_run,
            remote::buckets::create_remote_bucket,
            remote::buckets::delete_remote_bucket,
            remote::buckets::remote_provider,
            remote::bucket_settings::bucket_settings,
            remote::bucket_settings::set_bucket_versioning,
            remote::bucket_settings::set_bucket_public,
            explorer::favorites::favorites,
            explorer::favorites::add_favorite,
            explorer::favorites::remove_favorite,
            explorer::favorites::reorder_favorites,
            explorer::entries::read_directory,
            explorer::entries::read_directory_progressively,
            explorer::entries::cancel_directory_listing,
            explorer::entries::entry_details,
            explorer::entries::resolve_path,
            explorer::entries::path_exists,
            explorer::entries::search_directory,
            explorer::entries::cancel_search,
            explorer::entries::listing_changes,
            explorer::file_ops::create_item,
            explorer::file_ops::rename_item,
            explorer::opener::open_with_apps,
            explorer::opener::open_with,
            explorer::opener::open_path,
            explorer::opener::open_external_url,
            explorer::opener::open_terminal,
            explorer::opener::detect_terminals,
            explorer::opener::reveal_path,
            explorer::opener::default_app,
            app::menu::set_open_target,
            app::menu::app_menu,
            app::menu::trigger_menu,
            app::swipe_nav::set_swipe_context,
            app::quicklook::quick_look,
            app::quicklook::quick_look_update,
            app::quicklook::quick_look_close,
            media::media_url,
            media::html_preview::html_preview_url,
            media::thumbnails::image_thumbnails,
            media::thumbnails::cancel_thumbnails,
            media::viewer::open_viewer,
            media::viewer::viewer_target,
            explorer::sizes::scan_directory_sizes,
            explorer::sizes::cancel_directory_size_scan,
            explorer::info::read_file_info,
            explorer::exif::read_file_exif,
            explorer::exif::remove_file_exif,
            preview::read_file_preview,
            preview::epub::open_epub,
            preview::epub::read_epub_chapter,
            preview::sheet::read_spreadsheet,
            preview::rtf::open_rtf,
            preview::office::open_word,
            preview::office::open_presentation,
            preview::mail::open_mail,
            preview::mail::open_mbox,
            preview::mail::read_mbox_message,
            preview::vcard::open_vcards,
            preview::calendar::open_calendar,
            preview::torrent::open_torrent,
            preview::data::open_data,
            preview::comic::open_comic,
            preview::notebook::open_notebook,
            preview::database::open_database,
            preview::database::read_sqlite_table,
            preview::duckdb::open_duckdb,
            preview::duckdb::read_duckdb_table,
            preview::subtitle::open_subtitle,
            preview::certificate::open_certificate,
            preview::geo::open_geo,
            preview::fb2::open_fb2,
            preview::pcap::open_pcap,
            preview::iso::open_iso,
            preview::msg::open_msg,
            preview::sketch::open_sketch,
            preview::psd::open_psd,
            preview::dicom::open_dicom,
            preview::mobi::open_mobi,
            preview::avro::open_avro,
            preview::parquet::open_parquet,
            preview::arrow::open_arrow,
            explorer::recents::record_recent,
            explorer::recents::recents,
            explorer::recents::clear_recents,
            explorer::file_ops::copy_item,
            explorer::file_ops::move_item,
            explorer::file_ops::trash_item,
            explorer::file_ops::delete_item,
            explorer::file_transfer::copy_items,
            explorer::file_transfer::move_items,
            explorer::file_transfer::delete_items,
            system::volumes::disk_overview,
            system::git::git_branch,
            system::volumes::eject_volume,
            system::folder_usage::folder_usage,
            system::folder_usage::scan_folder_usage,
            system::trash::empty_trash,
            system::trash::open_system_settings,
            system::trash::request_full_disk_access,
            system::trash::open_trash,
            system::trash::trash_usage
        ]))
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
    // 5e: unmount only the shares this app session created.
    network::cleanup_session_mounts();
}
