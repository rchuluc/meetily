use crate::{
    audio::{ffmpeg::find_ffmpeg_path, retranscription::find_audio_file},
    database::commands::find_uv,
    state::AppState,
};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tokio::process::Command;

type Error = String;
static ACTIVE_ANALYSIS: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

static ANALYSIS_QUEUE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
struct AnalysisSlot {
    _guard: tokio::sync::MutexGuard<'static, ()>,
}

impl AnalysisSlot {
    async fn acquire(pool: &SqlitePool, meeting_id: &str, wait: bool) -> Result<Self, Error> {
        let title: String = sqlx::query_scalar("SELECT title FROM meetings WHERE id=?")
            .bind(meeting_id)
            .fetch_one(pool)
            .await
            .map_err(db_error)?;
        let guard = if wait {
            ANALYSIS_QUEUE.lock().await
        } else {
            ANALYSIS_QUEUE.try_lock().map_err(|_| {
                let active = ACTIVE_ANALYSIS.lock().unwrap_or_else(|e| e.into_inner());
                format!("Speaker analysis is running for “{}”. Try again after it finishes.", active.as_deref().unwrap_or("another meeting"))
            })?
        };
        let mut active = ACTIVE_ANALYSIS.lock().unwrap_or_else(|e| e.into_inner());
        *active = Some(if title.trim().is_empty() { meeting_id.to_owned() } else { title });
        Ok(Self { _guard: guard })
    }
}

impl Drop for AnalysisSlot {
    fn drop(&mut self) {
        *ACTIVE_ANALYSIS.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

static PREVIEW_SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn automatic_analysis_waits_while_manual_requests_identify_the_busy_meeting() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE meetings(id TEXT, title TEXT); INSERT INTO meetings VALUES('1','First call'),('2','Second call')")
            .execute(&pool).await.unwrap();
        let first = AnalysisSlot::acquire(&pool, "1", true).await.unwrap();
        let busy = AnalysisSlot::acquire(&pool, "2", false).await.err().unwrap();
        assert!(busy.contains("First call"));

        let next = AnalysisSlot::acquire(&pool, "2", true);
        tokio::pin!(next);
        assert!(tokio::time::timeout(std::time::Duration::from_millis(20), &mut next).await.is_err());
        drop(first);
        let _second = tokio::time::timeout(std::time::Duration::from_secs(2), next).await.unwrap().unwrap();
    }
}

fn db_error(e: sqlx::Error) -> Error {
    format!("Speaker database error: {e}")
}

#[derive(Serialize, FromRow)]
pub struct Speaker {
    id: i64,
    number: i64,
    name: Option<String>,
    attribution: String,
    sample_start: f64,
    sample_end: f64,
    can_remember: bool,
}
#[derive(Serialize)]
pub struct Review {
    speakers: Vec<Speaker>,
    profiles: Vec<String>,
    labels: HashMap<String, i64>,
    mixed: HashMap<String, Vec<i64>>,
    fragments: HashMap<String, Vec<Fragment>>,
}
#[derive(Serialize, FromRow)]
pub struct Fragment {
    estimated: bool,
    transcript_id: String,
    id: String,
    start: f64,
    end: f64,
    text: String,
    speaker_id: Option<i64>,
}
#[derive(Deserialize)]
struct Detected {
    start: f64,
    end: f64,
    turns: Vec<(f64, f64)>,
    vector: Option<Vec<f64>>,
}

#[tauri::command]
pub async fn speaker_review(
    state: State<'_, AppState>,
    meeting_id: String,
) -> Result<Review, Error> {
    let mut tx = state.db_manager.pool().begin().await.map_err(db_error)?;
    let speakers =
        sqlx::query_as("SELECT * FROM meeting_speakers WHERE meeting_id=? ORDER BY number")
            .bind(&meeting_id)
            .fetch_all(&mut *tx)
            .await
            .map_err(db_error)?;
    let profiles = sqlx::query_scalar("SELECT name FROM voice_profiles ORDER BY name")
        .fetch_all(&mut *tx)
        .await
        .map_err(db_error)?;
    let labels: Vec<(String, i64)> = sqlx::query_as(
        "SELECT transcript_id,speaker_id FROM transcript_speaker_labels WHERE meeting_id=?",
    )
    .bind(&meeting_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(db_error)?;
    let voices: Vec<(String, i64)> = sqlx::query_as(
        "SELECT transcript_id,speaker_id FROM transcript_mixed_voices WHERE meeting_id=? ORDER BY transcript_id,speaker_id",
    )
    .bind(&meeting_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(db_error)?;
    let mut mixed: HashMap<String, Vec<i64>> = HashMap::new();
    for (segment, speaker) in voices {
        mixed.entry(segment).or_default().push(speaker);
    }
    let parts: Vec<Fragment> = sqlx::query_as("SELECT f.transcript_id,'speaker-part:' || f.id AS id,f.start,f.end,f.text,f.speaker_id,f.estimated FROM speaker_fragments f JOIN transcripts t ON t.id=f.transcript_id WHERE t.meeting_id=? ORDER BY f.transcript_id,f.ordinal")
        .bind(&meeting_id).fetch_all(&mut *tx).await.map_err(db_error)?;
    let mut fragments: HashMap<String, Vec<Fragment>> = HashMap::new();
    for part in parts {
        fragments
            .entry(part.transcript_id.clone())
            .or_default()
            .push(part);
    }
    tx.commit().await.map_err(db_error)?;
    Ok(Review {
        speakers,
        profiles,
        labels: labels.into_iter().collect(),
        mixed,
        fragments,
    })
}

async fn recording(pool: &SqlitePool, meeting_id: &str) -> Result<PathBuf, Error> {
    let folder: Option<String> = sqlx::query_scalar("SELECT folder_path FROM meetings WHERE id=?")
        .bind(meeting_id)
        .fetch_one(pool)
        .await
        .map_err(db_error)?;
    find_audio_file(Path::new(
        &folder.ok_or("This meeting has no saved audio.")?,
    ))
    .map_err(|_| "Could not find this meeting’s recording.".into())
}

async fn run_model<T: serde::de::DeserializeOwned>(
    app: &AppHandle<impl Runtime>,
    audio: &Path,
    sample: Option<(f64, f64)>,
    count: Option<u32>,
) -> Result<T, Error> {
    let uv = find_uv(app).ok_or("Install uv before running local speaker analysis.")?;
    let script = app
        .path()
        .resolve(
            "speakers/meetily_speakers.py",
            tauri::path::BaseDirectory::Resource,
        )
        .map_err(|e| e.to_string())?;
    let models = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("speaker-models");
    let mut cmd = Command::new(uv);
    cmd.kill_on_drop(true)
        .args(["run", "--script"])
        .arg(script)
        .arg("--ffmpeg")
        .arg(find_ffmpeg_path().ok_or("FFmpeg unavailable.")?)
        .arg("--audio")
        .arg(audio)
        .arg("--models")
        .arg(models);
    if let Some((start, end)) = sample {
        cmd.arg("--sample")
            .arg(start.to_string())
            .arg(end.to_string());
    }
    if let Some(n) = count {
        if !(1..=32).contains(&n) {
            return Err("Enter between 1 and 32 speakers.".into());
        }
        cmd.arg("--count").arg(n.to_string());
    }
    let output = cmd.output().await.map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err("Local speaker analysis failed. Check the saved audio, available memory, and internet access for the first model download.".into());
    }
    serde_json::from_slice(&output.stdout)
        .map_err(|_| "Invalid local speaker model response.".into())
}

// Inputs are unit-normalized embeddings from the pinned WeSpeaker model.
// Require both a strong cosine match and separation from the runner-up.
fn match_voice<'a>(vector: &[f64], profiles: &'a [(String, Vec<f64>)]) -> Option<&'a str> {
    let mut scores: Vec<_> = profiles
        .iter()
        .filter(|(_, v)| v.len() == vector.len())
        .map(|(name, v)| (vector.iter().zip(v).map(|(a, b)| a * b).sum::<f64>(), name))
        .collect();
    scores.sort_by(|a, b| b.0.total_cmp(&a.0));
    let (score, name) = scores.first()?;
    (*score >= 0.75 && score - scores.get(1).map_or(0.0, |s| s.0) >= 0.1).then_some(name.as_str())
}

#[tauri::command]
pub async fn analyze_speakers(
    app: AppHandle,
    state: State<'_, AppState>,
    meeting_id: String,
    count: Option<u32>,
) -> Result<(), Error> {
    let pool = state.db_manager.pool();
    let _slot = AnalysisSlot::acquire(pool, &meeting_id, false).await?;
    detect_speakers(&app, pool, &meeting_id, count, false).await
}

async fn detect_speakers(app: &AppHandle<impl Runtime>, pool: &SqlitePool, meeting_id: &str,
    count: Option<u32>, replace: bool) -> Result<(), Error> {
    if !replace && sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM meeting_speakers WHERE meeting_id=?)")
        .bind(meeting_id).fetch_one(pool).await.map_err(db_error)? {
        return Ok(());
    }
    let groups: Vec<Detected> =
        run_model(app, &recording(pool, meeting_id).await?, None, count).await?;
    if groups.is_empty() {
        return Err("No speakers were detected.".into());
    }
    let mut tx = pool.begin().await.map_err(db_error)?;
    if replace {
        sqlx::query("DELETE FROM speaker_fragments WHERE transcript_id IN (SELECT id FROM transcripts WHERE meeting_id=?)")
            .bind(meeting_id).execute(&mut *tx).await.map_err(db_error)?;
        sqlx::query("DELETE FROM meeting_speakers WHERE meeting_id=?")
            .bind(meeting_id).execute(&mut *tx).await.map_err(db_error)?;
    }
    let rows: Vec<(String, String)> = sqlx::query_as("SELECT name,embedding FROM voice_profiles")
        .fetch_all(&mut *tx)
        .await
        .map_err(db_error)?;
    let profiles: Vec<_> = rows
        .into_iter()
        .map(|(n, v)| serde_json::from_str(&v).map(|v| (n, v)))
        .collect::<Result<_, _>>()
        .map_err(|_| "Unreadable saved voice profile.")?;
    for (index, group) in groups.into_iter().enumerate() {
        let name = group
            .vector
            .as_deref()
            .and_then(|v| match_voice(v, &profiles));
        let speaker = sqlx::query("INSERT INTO meeting_speakers(meeting_id,number,name,attribution,sample_start,sample_end,can_remember) VALUES(?,?,?,?,?,?,?)")
            .bind(&meeting_id).bind(index as i64+1).bind(name).bind(if name.is_some() {"voice_match"} else {"unknown"})
            .bind(group.start).bind(group.end).bind(group.vector.is_some()).execute(&mut *tx).await.map_err(db_error)?.last_insert_rowid();
        for (start, end) in group.turns {
            sqlx::query("INSERT INTO speaker_turns VALUES(?,?,?)")
                .bind(speaker)
                .bind(start)
                .bind(end)
                .execute(&mut *tx)
                .await
                .map_err(db_error)?;
        }
    }
    tx.commit().await.map_err(db_error)
}

#[tauri::command]
pub async fn split_speaker_turns(
    app: AppHandle,
    state: State<'_, AppState>,
    meeting_id: String,
) -> Result<u32, Error> {
    let pool = state.db_manager.pool();
    let _slot = AnalysisSlot::acquire(pool, &meeting_id, false).await?;
    align_speakers(&app, pool, &meeting_id).await
}

async fn align_speakers(app: &AppHandle<impl Runtime>, pool: &SqlitePool, meeting_id: &str) -> Result<u32, Error> {
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let models = data.join("models");
    let mut available: Vec<PathBuf> = std::fs::read_dir(models)
        .map_err(|_| "Download a local Whisper model in Settings → Transcription first.")?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|v| v.to_str())
                .is_some_and(|n| n.starts_with("ggml-") && n.ends_with(".bin"))
        })
        .collect();
    // Prefer multilingual large-v3 when installed; never download a model silently.
    available.sort_by_key(|p| {
        (
            p.file_name().is_none_or(|n| n != "ggml-large-v3.bin"),
            p.clone(),
        )
    });
    let model = available
        .first()
        .ok_or("Download a local Whisper model in Settings → Transcription first.")?;
    let script = app
        .path()
        .resolve(
            "speakers/meetily_split_turns.py",
            tauri::path::BaseDirectory::Resource,
        )
        .map_err(|e| e.to_string())?;
    let audio = recording(pool, meeting_id).await?;
    let output = Command::new(find_uv(app).ok_or("Install uv first.")?)
        .kill_on_drop(true)
        .args(["run", "--script"])
        .arg(script)
        .arg("--database")
        .arg(data.join("meeting_minutes.sqlite"))
        .arg("--meeting")
        .arg(meeting_id)
        .arg("--audio")
        .arg(audio)
        .arg("--model")
        .arg(model)
        .arg("--ffmpeg")
        .arg(find_ffmpeg_path().ok_or("FFmpeg unavailable.")?)
        .output()
        .await
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(
            "Local turn alignment failed. Completed turns are saved; retry to continue.".into(),
        );
    }
    serde_json::from_slice(&output.stdout).map_err(|_| "Invalid alignment result.".into())
}

/// Run after the transcript commits, independently of the originating screen.
pub(crate) fn enqueue_analysis<R: Runtime>(app: AppHandle<R>, meeting_id: String, replace: bool) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let pool = state.db_manager.pool();
        let title = sqlx::query_scalar::<_, String>("SELECT title FROM meetings WHERE id=?")
            .bind(&meeting_id).fetch_optional(pool).await.ok().flatten().unwrap_or_else(|| meeting_id.clone());
        let notify = |stage: &str, error: Option<String>| {
            let _ = app.emit("speaker-analysis-status", serde_json::json!({
                "meetingId": meeting_id, "title": title, "stage": stage, "error": error
            }));
        };
        notify("queued", None);
        let result: Result<(), Error> = async {
            let _slot = AnalysisSlot::acquire(pool, &meeting_id, true).await?;
            notify("detecting", None);
            detect_speakers(&app, pool, &meeting_id, None, replace).await?;
            notify("aligning", None);
            align_speakers(&app, pool, &meeting_id).await?;
            Ok(())
        }.await;
        match result {
            Ok(()) => notify("complete", None),
            Err(error) => notify("failed", Some(error)),
        }
    });
}

async fn sample_range(
    pool: &SqlitePool,
    meeting: &str,
    speaker: i64,
) -> Result<(f64, f64, bool), Error> {
    sqlx::query_as("SELECT sample_start,sample_end,can_remember FROM meeting_speakers WHERE meeting_id=? AND id=?")
        .bind(meeting).bind(speaker).fetch_one(pool).await.map_err(db_error)
}

#[tauri::command]
pub async fn speaker_sample(
    state: State<'_, AppState>,
    meeting_id: String,
    speaker_id: i64,
) -> Result<tauri::ipc::Response, Error> {
    let _permit = PREVIEW_SLOTS.acquire().await.map_err(|e| e.to_string())?;
    let pool = state.db_manager.pool();
    let (start, end, _) = sample_range(pool, &meeting_id, speaker_id).await?;
    let output = Command::new(find_ffmpeg_path().ok_or("FFmpeg unavailable.")?)
        .args([
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-ss",
        ])
        .arg(start.to_string())
        .arg("-i")
        .arg(recording(pool, &meeting_id).await?)
        .arg("-t")
        .arg((end - start).min(12.0).to_string())
        .args([
            "-map",
            "0:a:0",
            "-vn",
            "-map_metadata",
            "-1",
            "-ac",
            "1",
            "-ar",
            "24000",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "64k",
            "-f",
            "mp3",
            "pipe:1",
        ])
        .output()
        .await
        .map_err(|e| e.to_string())?;
    if !output.status.success() || output.stdout.len() < 2 {
        return Err("Unable to play this recording.".into());
    }
    Ok(tauri::ipc::Response::new(output.stdout))
}

#[tauri::command]
pub async fn name_speaker(
    app: AppHandle,
    state: State<'_, AppState>,
    meeting_id: String,
    speaker_id: i64,
    name: String,
    remember: bool,
) -> Result<(), Error> {
    let pool = state.db_manager.pool();
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 100 {
        return Err("Enter a name up to 100 characters.".into());
    }
    let (start, end, eligible) = sample_range(pool, &meeting_id, speaker_id).await?;
    let embedding = if remember {
        if !eligible {
            return Err("This speaker has no clean sample long enough to remember.".into());
        }
        let vector: Vec<f64> = run_model(
            &app,
            &recording(pool, &meeting_id).await?,
            Some((start, end)),
            None,
        )
        .await?;
        Some(serde_json::to_string(&vector).map_err(|e| e.to_string())?)
    } else {
        None
    };
    let mut tx = pool.begin().await.map_err(db_error)?;
    let changed = sqlx::query(
        "UPDATE meeting_speakers SET name=?,attribution='confirmed' WHERE meeting_id=? AND id=?",
    )
    .bind(name)
    .bind(meeting_id)
    .bind(speaker_id)
    .execute(&mut *tx)
    .await
    .map_err(db_error)?;
    if changed.rows_affected() != 1 {
        return Err("Speaker no longer exists.".into());
    }
    if let Some(vector) = embedding {
        sqlx::query("INSERT INTO voice_profiles(name,embedding) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET embedding=excluded.embedding")
            .bind(name).bind(vector).execute(&mut *tx).await.map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)
}

#[tauri::command]
pub async fn correct_speaker(
    state: State<'_, AppState>,
    meeting_id: String,
    transcript_id: String,
    speaker_id: i64,
) -> Result<(), Error> {
    if let Some(id) = transcript_id.strip_prefix("speaker-part:") {
        let changed = sqlx::query("UPDATE speaker_fragments SET speaker_id=?,estimated=0 WHERE id=? AND transcript_id IN (SELECT id FROM transcripts WHERE meeting_id=?) AND EXISTS (SELECT 1 FROM meeting_speakers WHERE id=? AND meeting_id=?)")
            .bind(speaker_id).bind(id).bind(&meeting_id).bind(speaker_id).bind(&meeting_id).execute(state.db_manager.pool()).await.map_err(db_error)?;
        if changed.rows_affected() != 1 {
            return Err("Speaker or turn no longer exists.".into());
        }
        return Ok(());
    }
    let changed = sqlx::query("INSERT OR REPLACE INTO transcript_speaker_edits(transcript_id,speaker_id) SELECT t.id,s.id FROM transcripts t JOIN meeting_speakers s ON s.meeting_id=t.meeting_id WHERE t.meeting_id=? AND t.id=? AND s.id=?")
        .bind(meeting_id).bind(transcript_id).bind(speaker_id).execute(state.db_manager.pool()).await.map_err(db_error)?;
    if changed.rows_affected() != 1 {
        return Err("Speaker or transcript no longer exists.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn reset_meeting_speakers(
    state: State<'_, AppState>,
    meeting_id: String,
) -> Result<(), Error> {
    let _slot = AnalysisSlot::acquire(state.db_manager.pool(), &meeting_id, false).await?;
    let mut tx = state.db_manager.pool().begin().await.map_err(db_error)?;
    sqlx::query("DELETE FROM speaker_fragments WHERE transcript_id IN (SELECT id FROM transcripts WHERE meeting_id=?)")
        .bind(&meeting_id).execute(&mut *tx).await.map_err(db_error)?;
    sqlx::query("DELETE FROM meeting_speakers WHERE meeting_id=?")
        .bind(meeting_id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)
}

#[tauri::command]
pub async fn forget_voice(state: State<'_, AppState>, name: String) -> Result<(), Error> {
    let mut tx = state.db_manager.pool().begin().await.map_err(db_error)?;
    sqlx::query("DELETE FROM voice_profiles WHERE name=?")
        .bind(&name)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    sqlx::query("UPDATE meeting_speakers SET name=NULL,attribution='unknown' WHERE name=? COLLATE NOCASE AND attribution='voice_match'")
        .bind(name).execute(&mut *tx).await.map_err(db_error)?;
    tx.commit().await.map_err(db_error)
}
