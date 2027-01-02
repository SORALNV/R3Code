use std::{
    fs::File,
    io::{self, Read, Seek, Write},
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use time::OffsetDateTime;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseNote {
    version: String,
    items: Vec<String>,
    total_items: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    released_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    intro: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateState {
    enabled: bool,
    status: String,
    channel: String,
    current_version: String,
    host_arch: String,
    app_arch: String,
    running_under_arm64_translation: bool,
    available_version: Option<String>,
    downloaded_version: Option<String>,
    release_notes: Vec<ReleaseNote>,
    omitted_release_count: usize,
    download_percent: Option<f64>,
    checked_at: Option<String>,
    message: Option<String>,
    error_context: Option<String>,
    can_retry: bool,
}

// The updater verifies the signed archive and version during download. Keep an
// anonymous file and the digest of those verified bytes until the user confirms.
struct Archive {
    file: File,
    digest: [u8; 32],
    size: usize,
}

impl Archive {
    fn stage(bytes: &[u8]) -> io::Result<Self> {
        let mut file = tempfile::tempfile()?;
        file.write_all(bytes)?;
        Ok(Self {
            file,
            digest: Sha256::digest(bytes).into(),
            size: bytes.len(),
        })
    }

    fn read_verified(&mut self) -> io::Result<Vec<u8>> {
        self.file.rewind()?;
        let mut bytes = Vec::with_capacity(self.size);
        (&mut self.file)
            .take(self.size as u64 + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() != self.size || Sha256::digest(&bytes)[..] != self.digest {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Update changed. Download again.",
            ));
        }
        Ok(bytes)
    }
}

struct Inner {
    state: UpdateState,
    pending: Option<Update>,
    downloaded: Option<Archive>,
}

pub struct UpdaterHandle {
    inner: Mutex<Inner>,
    action: tokio::sync::Mutex<()>,
}

impl UpdaterHandle {
    pub fn new(app: &AppHandle) -> Self {
        let arch = current_arch();
        Self {
            action: tokio::sync::Mutex::new(()),
            inner: Mutex::new(Inner {
                state: UpdateState {
                    enabled: true,
                    status: "idle".into(),
                    channel: "latest".into(),
                    current_version: app.package_info().version.to_string(),
                    host_arch: arch.clone(),
                    app_arch: arch,
                    running_under_arm64_translation: false,
                    available_version: None,
                    downloaded_version: None,
                    release_notes: Vec::new(),
                    omitted_release_count: 0,
                    download_percent: None,
                    checked_at: None,
                    message: None,
                    error_context: None,
                    can_retry: false,
                },
                pending: None,
                downloaded: None,
            }),
        }
    }

    fn state(&self) -> UpdateState {
        self.inner.lock().unwrap().state.clone()
    }

    fn set_state(&self, change: impl FnOnce(&mut UpdateState)) -> UpdateState {
        let mut inner = self.inner.lock().unwrap();
        change(&mut inner.state);
        inner.state.clone()
    }

    fn set_pending(&self, pending: Option<Update>, downloaded: Option<Archive>) {
        let mut inner = self.inner.lock().unwrap();
        inner.pending = pending;
        inner.downloaded = downloaded;
    }

    fn take_download(&self) -> Option<(Update, Archive)> {
        let mut inner = self.inner.lock().unwrap();
        let update = inner.pending.clone()?;
        let bytes = inner.downloaded.take()?;
        Some((update, bytes))
    }

    fn restore_download(&self, update: Update, bytes: Archive) {
        let mut inner = self.inner.lock().unwrap();
        inner.pending = Some(update);
        inner.downloaded = Some(bytes);
    }
}

fn current_arch() -> String {
    match std::env::consts::ARCH {
        "aarch64" => "arm64".into(),
        "x86_64" => "x64".into(),
        _ => "other".into(),
    }
}

fn now_iso() -> String {
    OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_else(|_| {
            let seconds = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|duration| duration.as_secs())
                .unwrap_or(0);
            format!("{seconds}")
        })
}

fn release_note(
    version: &str,
    body: Option<&str>,
    date: Option<OffsetDateTime>,
) -> Option<ReleaseNote> {
    let text = body?.trim();
    if text.is_empty() {
        return None;
    }
    let items = text
        .lines()
        .filter_map(|line| {
            let line = line.trim();
            line.strip_prefix("- ")
                .or_else(|| line.strip_prefix("* "))
                .map(|item| item.trim().to_string())
        })
        .filter(|item| !item.is_empty())
        .collect::<Vec<_>>();
    let intro = items.is_empty().then(|| text.to_string());
    Some(ReleaseNote {
        version: version.to_string(),
        total_items: items.len(),
        items,
        released_at: date.and_then(|value| {
            value
                .format(&time::format_description::well_known::Rfc3339)
                .ok()
        }),
        intro,
    })
}

fn error_state(state: &mut UpdateState, context: &str, message: String) {
    state.status = "error".into();
    state.error_context = Some(context.into());
    state.message = Some(message);
    state.can_retry = true;
}

#[tauri::command]
pub async fn r3_update(
    app: AppHandle,
    handle: State<'_, UpdaterHandle>,
    action: String,
    expected_version: Option<String>,
) -> Result<serde_json::Value, String> {
    // One writer even across window reloads. State reads remain available for progress.
    let _guard = if action == "state" {
        None
    } else {
        Some(
            handle
                .action
                .try_lock()
                .map_err(|_| "An update is already in progress.")?,
        )
    };
    match action.as_str() {
        "state" => serde_json::to_value(handle.state()).map_err(|error| error.to_string()),
        "check" => Ok(check(&app, &handle).await),
        "download" => Ok(download(&handle).await),
        "install" => Ok(install(&app, &handle, expected_version).await),
        _ => Err(format!("unknown update action: {action}")),
    }
}

async fn check(app: &AppHandle, handle: &UpdaterHandle) -> serde_json::Value {
    handle.set_state(|state| {
        state.status = "checking".into();
        state.message = None;
        state.error_context = None;
        state.can_retry = false;
    });
    let updater = match app.updater() {
        Ok(updater) => updater,
        Err(error) => {
            handle.set_pending(None, None);
            let state = handle.set_state(|state| error_state(state, "check", error.to_string()));
            return json!({ "checked": false, "state": state });
        }
    };
    match updater.check().await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            let notes = release_note(&version, update.body.as_deref(), update.date)
                .into_iter()
                .collect::<Vec<_>>();
            handle.set_pending(Some(update), None);
            let state = handle.set_state(|state| {
                state.status = "available".into();
                state.available_version = Some(version);
                state.downloaded_version = None;
                state.release_notes = notes;
                state.omitted_release_count = 0;
                state.download_percent = None;
                state.checked_at = Some(now_iso());
                state.message = None;
                state.error_context = None;
                state.can_retry = false;
            });
            json!({ "checked": true, "state": state })
        }
        Ok(None) => {
            handle.set_pending(None, None);
            let state = handle.set_state(|state| {
                state.status = "up-to-date".into();
                state.available_version = None;
                state.downloaded_version = None;
                state.release_notes = Vec::new();
                state.omitted_release_count = 0;
                state.download_percent = None;
                state.checked_at = Some(now_iso());
                state.message = None;
                state.error_context = None;
                state.can_retry = false;
            });
            json!({ "checked": true, "state": state })
        }
        Err(error) => {
            handle.set_pending(None, None);
            let state = handle.set_state(|state| error_state(state, "check", error.to_string()));
            json!({ "checked": false, "state": state })
        }
    }
}

async fn download(handle: &UpdaterHandle) -> serde_json::Value {
    let Some(update) = handle.inner.lock().unwrap().pending.clone() else {
        let state = handle
            .set_state(|state| error_state(state, "download", "No update is available.".into()));
        return json!({ "accepted": false, "completed": false, "state": state });
    };
    handle.set_state(|state| {
        state.status = "downloading".into();
        state.download_percent = Some(0.0);
        state.message = None;
        state.error_context = None;
        state.can_retry = false;
    });
    let mut received = 0u64;
    let result = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                let percent = total
                    .filter(|total| *total > 0)
                    .map(|total| (received as f64 / total as f64 * 100.0).min(100.0));
                handle.set_state(|state| {
                    state.download_percent = percent;
                });
            },
            || {},
        )
        .await;
    match result
        .map_err(|e| e.to_string())
        .and_then(|bytes| Archive::stage(&bytes).map_err(|e| e.to_string()))
    {
        Ok(bytes) => {
            handle.set_pending(Some(update.clone()), Some(bytes));
            let state = handle.set_state(|state| {
                state.status = "downloaded".into();
                state.downloaded_version = Some(update.version.clone());
                state.download_percent = Some(100.0);
                state.checked_at = Some(now_iso());
                state.message = None;
                state.error_context = None;
                state.can_retry = false;
            });
            json!({ "accepted": true, "completed": true, "state": state })
        }
        Err(error) => {
            handle.set_pending(Some(update), None);
            let state = handle.set_state(|state| error_state(state, "download", error));
            json!({ "accepted": true, "completed": false, "state": state })
        }
    }
}

async fn install(
    app: &AppHandle,
    handle: &UpdaterHandle,
    expected_version: Option<String>,
) -> serde_json::Value {
    if let Some(expected) = expected_version.as_deref() {
        if handle.state().downloaded_version.as_deref() != Some(expected) {
            return json!({ "accepted": false, "completed": false, "state": handle.state() });
        }
    }
    let Some((update, mut archive)) = handle.take_download() else {
        let state = handle.set_state(|state| {
            error_state(state, "install", "No update has been downloaded.".into())
        });
        return json!({ "accepted": false, "completed": false, "state": state });
    };
    let bytes = match archive.read_verified() {
        Ok(bytes) => bytes,
        Err(error) => {
            let state = handle.set_state(|state| {
                state.downloaded_version = None;
                error_state(state, "download", error.to_string());
            });
            return json!({ "accepted": true, "completed": false, "state": state });
        }
    };
    match update.install(&bytes) {
        Ok(()) => {
            let state = handle.state();
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(300));
                app.restart();
            });
            json!({ "accepted": true, "completed": true, "state": state })
        }
        Err(error) => {
            handle.restore_download(update, archive);
            let state = handle.set_state(|state| error_state(state, "install", error.to_string()));
            json!({ "accepted": true, "completed": false, "state": state })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn staged_update_is_reusable_but_tampering_is_rejected() {
        let mut archive = Archive::stage(b"package").unwrap();
        assert_eq!(archive.read_verified().unwrap(), b"package");
        assert_eq!(archive.read_verified().unwrap(), b"package");
        archive.file.rewind().unwrap();
        archive.file.write_all(b"changed").unwrap();
        assert!(archive.read_verified().is_err());
    }

    #[test]
    fn extracts_release_notes_from_bullets() {
        let note = release_note(
            "0.2.7",
            Some("Intro line\n- **Fix** one thing\n* Two things"),
            None,
        )
        .unwrap();
        assert_eq!(note.items, vec!["**Fix** one thing", "Two things"]);
        assert_eq!(note.total_items, 2);
        assert!(note.intro.is_none());
    }

    #[test]
    fn keeps_paragraph_release_notes_as_intro() {
        let note = release_note("0.2.7", Some("A short summary."), None).unwrap();
        assert!(note.items.is_empty());
        assert_eq!(note.intro.as_deref(), Some("A short summary."));
    }

    #[test]
    fn ignores_empty_release_notes() {
        assert!(release_note("0.2.7", None, None).is_none());
        assert!(release_note("0.2.7", Some("  "), None).is_none());
    }
}
