use log::{error, info};
use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};

use super::manager::DatabaseManager;
use crate::state::AppState;

#[derive(Serialize)]
pub struct McpSetup {
    server_name: String,
    uv: String,
    script: PathBuf,
    database: PathBuf,
}

#[tauri::command]
pub fn get_mcp_setup(app: AppHandle) -> Result<McpSetup, String> {
    let script = app.path()
        .resolve("mcp/meetily_mcp.py", tauri::path::BaseDirectory::Resource)
        .map_err(|e| e.to_string())?;
    if !script.is_file() {
        return Err("The Meetily MCP server script is missing from this build.".into());
    }
    let database = app.path().app_data_dir().map_err(|e| e.to_string())?
        .join("meeting_minutes.sqlite");
    let uv = find_uv(&app);
    Ok(McpSetup {
        server_name: if app.config().identifier == "com.meetily.ai" { "meetily" } else { "meetily-dev" }.into(),
        uv: uv.map(|path| path.to_string_lossy().into_owned()).unwrap_or_else(|| "uv".into()),
        script,
        database,
    })
}

pub(crate) fn find_uv(app: &AppHandle<impl tauri::Runtime>) -> Option<PathBuf> {
    which::which("uv").ok().or_else(|| {
        let executable = format!("uv{}", std::env::consts::EXE_SUFFIX);
        let local = app.path().home_dir().ok()?.join(".local/bin").join(executable);
        local.is_file().then_some(local)
    })
}

#[tauri::command]
pub async fn list_meeting_tags(state: tauri::State<'_, AppState>) -> Result<Vec<String>, String> {
    sqlx::query_scalar("SELECT name FROM tag_catalog ORDER BY name")
        .fetch_all(state.db_manager.pool())
        .await
        .map_err(|e| format!("Could not load available tags: {e}"))
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct MeetingTagAssignment {
    meeting_id: String,
    tag: String,
}

#[tauri::command]
pub async fn list_meeting_tag_assignments(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<MeetingTagAssignment>, String> {
    sqlx::query_as::<_, MeetingTagAssignment>(
        "SELECT meeting_id, tag FROM meeting_tags ORDER BY meeting_id, tag",
    )
    .fetch_all(state.db_manager.pool())
    .await
    .map_err(|e| format!("Could not load meeting folders: {e}"))
}

fn valid_tag_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 || name.contains(',') {
        return Err("Use a folder name of 1–80 characters without commas.".into());
    }
    Ok(name)
}

#[tauri::command]
pub async fn create_meeting_tag(
    state: tauri::State<'_, AppState>,
    name: String,
) -> Result<(), String> {
    let name = valid_tag_name(&name)?;
    sqlx::query("INSERT INTO tag_catalog (name) VALUES (?)")
        .bind(name)
        .execute(state.db_manager.pool())
        .await
        .map_err(|_| "That folder already exists or could not be created.".to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn rename_meeting_tag(
    state: tauri::State<'_, AppState>,
    old_name: String,
    new_name: String,
) -> Result<(), String> {
    let new_name = valid_tag_name(&new_name)?;
    let mut tx = state.db_manager.pool().begin().await.map_err(|e| e.to_string())?;
    let changed = sqlx::query("UPDATE tag_catalog SET name = ? WHERE name = ?")
        .bind(new_name)
        .bind(&old_name)
        .execute(&mut *tx)
        .await
        .map_err(|_| "That folder name is already in use.".to_string())?;
    if changed.rows_affected() == 0 {
        return Err("Folder not found.".into());
    }
    sqlx::query("UPDATE meeting_tags SET tag = ? WHERE tag = ?")
        .bind(new_name)
        .bind(&old_name)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Could not rename meeting tags: {e}"))?;
    tx.commit().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_meeting_tag(
    state: tauri::State<'_, AppState>,
    name: String,
) -> Result<(), String> {
    let mut tx = state.db_manager.pool().begin().await.map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM meeting_tags WHERE tag = ?")
        .bind(&name)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM tag_catalog WHERE name = ?")
        .bind(&name)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_meeting_tags(
    state: tauri::State<'_, AppState>,
    meeting_id: String,
) -> Result<Vec<String>, String> {
    sqlx::query_scalar("SELECT tag FROM meeting_tags WHERE meeting_id = ? ORDER BY tag")
        .bind(meeting_id)
        .fetch_all(state.db_manager.pool())
        .await
        .map_err(|e| format!("Could not load tags: {e}"))
}

#[tauri::command]
pub async fn set_meeting_tags(
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    tags: Vec<String>,
) -> Result<Vec<String>, String> {
    let mut tags: Vec<String> = tags
        .into_iter()
        .map(|tag| tag.trim().to_owned())
        .filter(|tag| !tag.is_empty())
        .collect();
    tags.sort_by_key(|tag| tag.to_ascii_lowercase());
    tags.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
    if tags.len() > 32
        || tags
            .iter()
            .any(|tag| tag.chars().count() > 80 || tag.contains(','))
    {
        return Err("Use at most 32 tags, each up to 80 characters without commas.".into());
    }
    let mut tx = state
        .db_manager
        .pool()
        .begin()
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM meeting_tags WHERE meeting_id = ?")
        .bind(&meeting_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    for tag in &tags {
        sqlx::query("INSERT INTO meeting_tags (meeting_id, tag) VALUES (?, ?)")
            .bind(&meeting_id)
            .bind(tag)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(tags)
}

#[derive(Serialize)]
pub struct DatabaseCheckResult {
    pub exists: bool,
    pub size: u64,
}

/// Check if this is the first launch (no database exists yet)
#[tauri::command]
pub async fn check_first_launch(app: AppHandle) -> Result<bool, String> {
    DatabaseManager::is_first_launch(&app)
        .await
        .map_err(|e| format!("Failed to check first launch: {}", e))
}

/// Open a dialog to select a folder or file for legacy database import
#[tauri::command]
pub async fn select_legacy_database_path(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    info!("Opening dialog to select legacy database location");

    let file_path = app
        .dialog()
        .file()
        .add_filter("Database Files", &["db"])
        .blocking_pick_file();

    if let Some(path) = file_path {
        let path_str = path.to_string();
        info!("User selected path: {}", path_str);
        Ok(Some(path_str))
    } else {
        info!("User cancelled file selection");
        Ok(None)
    }
}

/// Detect legacy database from a selected path (root repo, backend folder, or db file)
#[tauri::command]
pub async fn detect_legacy_database(selected_path: String) -> Result<Option<String>, String> {
    let path = PathBuf::from(&selected_path);

    info!("Detecting legacy database from path: {}", selected_path);

    // Case 1: User selected the .db file directly
    if path.is_file() {
        if let Some(extension) = path.extension() {
            if extension == "db" {
                info!("Direct .db file selected: {}", selected_path);
                return Ok(Some(selected_path));
            }
        }
    }

    // Case 2: User selected directory containing meeting_minutes.db
    if path.is_dir() {
        let direct_db = path.join("meeting_minutes.db");
        if direct_db.exists() && direct_db.is_file() {
            let db_path = direct_db.to_string_lossy().to_string();
            info!("Found database in selected directory: {}", db_path);
            return Ok(Some(db_path));
        }

        // Case 3: User selected root repo (check backend subdirectory)
        let backend_db = path.join("backend").join("meeting_minutes.db");
        if backend_db.exists() && backend_db.is_file() {
            let db_path = backend_db.to_string_lossy().to_string();
            info!("Found database in backend subdirectory: {}", db_path);
            return Ok(Some(db_path));
        }
    }

    info!("No legacy database found at path: {}", selected_path);
    Ok(None)
}

/// Check for legacy database in the default app data directory
#[tauri::command]
pub async fn check_default_legacy_database(app: AppHandle) -> Result<Option<String>, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?;

    let legacy_db = app_data_dir.join("meeting_minutes.db");
    info!("Checking for default legacy database at: {:?}", legacy_db);

    if legacy_db.exists() && legacy_db.is_file() {
        let path_str = legacy_db.to_string_lossy().to_string();
        info!("Found default legacy database: {}", path_str);
        Ok(Some(path_str))
    } else {
        info!("No default legacy database found");
        Ok(None)
    }
}

/// Check if the Homebrew database exists and return its size
/// This is specifically for detecting old Python backend installations
#[tauri::command]
pub async fn check_homebrew_database(path: String) -> Result<Option<DatabaseCheckResult>, String> {
    let db_path = PathBuf::from(&path);
    
    info!("Checking for Homebrew database at: {}", path);
    
    // Check if file exists and is a regular file
    if db_path.exists() && db_path.is_file() {
        // Get file metadata to check size
        match std::fs::metadata(&db_path) {
            Ok(metadata) => {
                let size = metadata.len();
                info!("Found Homebrew database: {} ({} bytes)", path, size);
                
                // Only consider it valid if it has content (not empty)
                if size > 0 {
                    Ok(Some(DatabaseCheckResult {
                        exists: true,
                        size,
                    }))
                } else {
                    info!("Database file exists but is empty");
                    Ok(None)
                }
            }
            Err(e) => {
                error!("Failed to read database metadata: {}", e);
                Ok(None)
            }
        }
    } else {
        info!("No database found at Homebrew location");
        Ok(None)
    }
}

/// Import legacy database and initialize the database manager
#[tauri::command]
pub async fn import_and_initialize_database(
    app: AppHandle,
    legacy_db_path: String,
) -> Result<(), String> {
    info!(
        "Starting import of legacy database from: {}",
        legacy_db_path
    );

    // Import and get initialized manager
    let db_manager = DatabaseManager::import_legacy_database(&app, &legacy_db_path)
        .await
        .map_err(|e| {
            error!("Failed to import legacy database: {}", e);
            format!("Failed to import database: {}", e)
        })?;

    // Update app state with the new manager
    app.manage(AppState { db_manager });

    info!("Legacy database imported and initialized successfully");

    // Emit event to notify frontend that database is ready
    app.emit("database-initialized", ())
        .map_err(|e| format!("Failed to emit database-initialized event: {}", e))?;

    Ok(())
}

/// Initialize a fresh database (for users who don't want to import)
#[tauri::command]
pub async fn initialize_fresh_database(app: AppHandle) -> Result<(), String> {
    info!("Initializing fresh database");

    let db_manager = DatabaseManager::new_from_app_handle(&app)
        .await
        .map_err(|e| {
            error!("Failed to initialize fresh database: {}", e);
            format!("Failed to initialize database: {}", e)
        })?;

    // Update app state with the new manager
    app.manage(AppState { db_manager: db_manager.clone() });

    // Set default model configuration for fresh installs
    let pool = db_manager.pool();
    
    let default_summary_model = crate::summary::summary_engine::commands::get_recommended_summary_model_for_current_system()
        .unwrap_or("qwen3.5:2b");

    // Default Summary Model: Built-in AI (Qwen recommendation for this system)
    if let Err(e) = crate::database::repositories::setting::SettingsRepository::save_model_config(
        pool,
        "builtin-ai",
        default_summary_model,
        "large-v3", // Default whisper model (unused for builtin but required)
        None,
    ).await {
        error!("Failed to set default summary model config: {}", e);
    }

    // Default Transcription Model: Whisper Large v3
    if let Err(e) = crate::database::repositories::setting::SettingsRepository::save_transcript_config(
        pool,
        "localWhisper",
        crate::config::DEFAULT_WHISPER_MODEL,
    ).await {
        error!("Failed to set default transcription model config: {}", e);
    }

    info!("Fresh database initialized successfully with default models");

    // Emit event to notify frontend that database is ready
    app.emit("database-initialized", ())
        .map_err(|e| format!("Failed to emit database-initialized event: {}", e))?;

    Ok(())
}

/// Get the database directory path
#[tauri::command]
pub async fn get_database_directory(app: AppHandle) -> Result<String, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?;

    Ok(app_data_dir.to_string_lossy().to_string())
}

/// Open the database folder in the system file explorer
#[tauri::command]
pub async fn open_database_folder(app: AppHandle) -> Result<(), String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?;

    // Ensure directory exists before trying to open it
    if !app_data_dir.exists() {
        std::fs::create_dir_all(&app_data_dir)
            .map_err(|e| format!("Failed to create directory: {}", e))?;
    }

    let folder_path = app_data_dir.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&folder_path)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&folder_path)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&folder_path)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {}", e))?;
    }

    info!("Opened database folder: {}", folder_path);
    Ok(())
}
