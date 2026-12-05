mod acp;
mod agent;
mod ask;
mod capture;
mod commands;
mod db;
mod error;
mod events;
mod explain;
mod fsops;
mod git;
mod managed_by;
mod paths;
mod patterns;
mod review;
mod scanner;
mod state;
mod sync;
mod trash;
mod watcher;

use tauri::Manager as _;

use db::Db;
use state::AppState;

const DB_FILE: &str = "index.db";

pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_focus();
                }
            }))
            .plugin(tauri_plugin_window_state::Builder::default().build())
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init());
    }

    builder
        // Without a level the watcher logs a TRACE line for every file event
        // under every watched project.
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .level_for("notify", log::LevelFilter::Warn)
                .level_for("notify_debouncer_full", log::LevelFilter::Warn)
                .build(),
        )
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            let db = Db::open(&app_data_dir.join(DB_FILE))?;
            commands::roots::seed_default_roots(&db)?;
            app.manage(AppState::new(
                db,
                app_data_dir.join("prompt-attachments"),
                app_data_dir.join("agent-conversations"),
                app_data_dir.join("acp-agents"),
                app_data_dir.join("explainer-plugin"),
                app_data_dir.join("reviews"),
            ));

            let handle = app.handle().clone();
            let state = handle.state::<AppState>();
            commands::watcher::start_if_enabled(&handle, &state.db.clone(), &state)?;
            if let Some(window) = app.get_webview_window("capture-overlay") {
                window.set_ignore_cursor_events(true)?;
            }
            capture::start(&handle);
            review::cleanup::start(&handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::roots::list_roots,
            commands::roots::add_root,
            commands::roots::set_root_enabled,
            commands::roots::remove_root,
            commands::destinations::list_destination_folders,
            commands::destinations::resolve_destination_folder,
            commands::favorite_projects::list_favorite_projects,
            commands::favorite_projects::set_project_favorite,
            commands::prompts::list_prompt_history,
            commands::prompts::create_prompt,
            commands::prompts::read_prompt_attachment,
            commands::prompts::delete_prompt,
            capture::capture_access_status,
            capture::request_capture_access,
            commands::scan::start_scan,
            commands::scan::cancel_scan,
            commands::files::list_files,
            commands::files::read_file,
            commands::files::write_file,
            commands::suggestion::save_suggestion,
            commands::files::trash_file,
            commands::files::list_duplicates,
            commands::files::list_file_links,
            commands::files::list_folder,
            commands::files::list_skills_holding_more,
            commands::history::file_history,
            commands::history::file_commit_change,
            commands::history::file_working_change,
            commands::watcher::get_watcher_status,
            commands::watcher::set_watcher_enabled,
            commands::sync::list_sync_groups,
            commands::sync::create_sync_group,
            commands::sync::set_canonical,
            commands::sync::add_members,
            commands::sync::remove_member,
            commands::sync::delete_sync_group,
            commands::sync::preview_sync,
            commands::sync::apply_sync,
            commands::sync::list_backups,
            commands::sync::restore_backup,
            commands::sync::diff_files,
            commands::install::install_files,
            commands::agent::agent_status,
            commands::agent::agent_catalog,
            commands::agent::agent_prepare,
            commands::agent::agent_sign_in,
            commands::agent::agent_send,
            commands::agent::agent_conversations,
            commands::agent::agent_conversation,
            commands::agent::agent_cancel,
            commands::explain::explain_send,
            commands::explain::explain_cancel,
            commands::explain::explain_conversations,
            commands::explain::explain_conversation,
            commands::explain::explain_recent_projects,
            commands::explain::explain_read_source,
            commands::explain::explain_atlas,
            commands::review::review_inbox,
            commands::review::review_open,
            commands::review::review_choose_source,
            commands::review::review_cancel,
            commands::review::review_get,
            commands::review::review_changes,
            commands::review::review_files,
            commands::review::review_commits,
            commands::review::review_set_viewed,
            commands::review::review_threads,
            commands::review::review_check,
            commands::review::review_update,
            commands::review::review_discard,
            commands::review::review_touch,
            commands::review::review_storage,
            commands::review::review_delete_all,
            commands::review::review_forget_source,
            commands::patterns::patterns_state,
            commands::patterns::patterns_analyze,
            commands::patterns::patterns_cancel,
            commands::patterns::patterns_dismiss,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
