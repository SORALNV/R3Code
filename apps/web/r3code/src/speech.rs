//! Runs the upstream Apple Speech helper (native/apple-speech) for dictation. Audio
//! stays on this Mac; the result shape is the desktop bridge's `appleSpeech`.

use serde_json::{json, Value};
use std::{
    fs::OpenOptions,
    io::Write,
    os::unix::fs::OpenOptionsExt,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tauri::ipc::{InvokeBody, Request};

const SAMPLE_RATE: u32 = 16_000;
// 30 minutes of 16 kHz mono Float32.
const MAX_PCM_BYTES: usize = SAMPLE_RATE as usize * 4 * 60 * 30;

fn failure(code: &str) -> Value {
    json!({ "ok": false, "code": code })
}

fn valid_locale(locale: &str) -> bool {
    !locale.is_empty()
        && locale.len() <= 64
        && locale
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'-' | b'_'))
}

async fn run(args: &[&str], timeout: Duration) -> Value {
    let Ok(helper) = std::env::current_exe().map(|exe| {
        exe.with_file_name("")
            .join("../Resources/apple-speech/t3-apple-speech")
    }) else {
        return failure("unavailable");
    };
    let child = tokio::process::Command::new(helper)
        .args(args)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    // The helper needs macOS 26, so an older system cannot launch it at all.
    let Ok(finished) = tokio::time::timeout(timeout, child).await else {
        return failure("failed");
    };
    let Ok(output) = finished else {
        return failure("unavailable");
    };
    match output.status.code() {
        Some(0) => serde_json::from_slice::<Value>(&output.stdout)
            .ok()
            .and_then(|reply| reply.get("value")?.as_str().map(str::to_owned))
            .map_or_else(
                || failure("failed"),
                |value| json!({ "ok": true, "value": value }),
            ),
        Some(2) => failure("unsupported-locale"),
        Some(3) => failure("unavailable"),
        _ => failure("failed"),
    }
}

fn trusted(window: &tauri::WebviewWindow) -> bool {
    window.label() == "main" && window.url().is_ok_and(|url| super::bundled(&url))
}

#[tauri::command]
pub async fn speech(window: tauri::WebviewWindow, action: String) -> Result<Value, String> {
    if !trusted(&window) {
        return Err("denied".into());
    }
    if action == "available" {
        return Ok(run(&["available"], Duration::from_secs(10)).await);
    }
    match action.strip_prefix("prepare:") {
        // The first use of a language downloads Apple's model.
        Some(locale) if valid_locale(locale) => {
            Ok(run(&["prepare", locale], Duration::from_secs(600)).await)
        }
        _ => Err("unsupported".into()),
    }
}

/// 16 kHz mono Float32 PCM to the 16-bit WAV that AVAudioFile reads.
fn wav(pcm: &[u8]) -> Vec<u8> {
    let data = (pcm.len() / 4 * 2) as u32;
    let mut out = Vec::with_capacity(44 + data as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    out.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data.to_le_bytes());
    for &sample in pcm.as_chunks::<4>().0 {
        let value = f32::from_le_bytes(sample);
        // NaN casts to 0.
        out.extend_from_slice(&((value.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes());
    }
    out
}

struct Recording(PathBuf);
impl Recording {
    fn write(pcm: &[u8]) -> std::io::Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!(
            "r3code-speech-{}-{}.wav",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let mut file = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&path)?;
        let recording = Self(path);
        file.write_all(&wav(pcm))?;
        Ok(recording)
    }
}
impl Drop for Recording {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

#[tauri::command]
pub async fn transcribe(
    window: tauri::WebviewWindow,
    request: Request<'_>,
) -> Result<Value, String> {
    if !trusted(&window) {
        return Err("denied".into());
    }
    let locale = request
        .headers()
        .get("x-locale")
        .and_then(|value| value.to_str().ok())
        .filter(|locale| valid_locale(locale))
        .ok_or("unsupported")?;
    // Tauri falls back to a JSON byte array when its binary IPC is unavailable.
    let pcm = match request.body() {
        InvokeBody::Raw(bytes) => std::borrow::Cow::Borrowed(bytes),
        InvokeBody::Json(value) => std::borrow::Cow::Owned(
            serde_json::from_value::<Vec<u8>>(value.clone()).map_err(|_| "unsupported")?,
        ),
    };
    if pcm.is_empty() || pcm.len() % 4 != 0 || pcm.len() > MAX_PCM_BYTES {
        return Ok(failure("failed"));
    }
    let Ok(recording) = Recording::write(&pcm) else {
        return Ok(failure("failed"));
    };
    let Some(path) = recording.0.to_str() else {
        return Ok(failure("failed"));
    };
    // Faster than real time, so never longer than the recording itself lasted.
    let seconds = (pcm.len() / 4) as u64 / u64::from(SAMPLE_RATE);
    Ok(run(
        &["transcribe", locale, path],
        Duration::from_secs(seconds.max(300)),
    )
    .await)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wav_holds_clamped_16_bit_samples() {
        let pcm: Vec<u8> = [0.0f32, 2.0, -2.0, f32::NAN]
            .iter()
            .flat_map(|sample| sample.to_le_bytes())
            .collect();
        let out = wav(&pcm);
        assert_eq!(out.len(), 52);
        assert_eq!(&out[44..], [0, 0, 0xff, 0x7f, 0x01, 0x80, 0, 0]);
    }
}
