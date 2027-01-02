//! Native macOS notifications and Dock badge for the R3Code shell. Notification
//! Center only ever receives an opaque id and a generic alert title.

use std::ffi::{c_char, CStr, CString};
use std::sync::OnceLock;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use tokio::sync::oneshot;

type Pending = oneshot::Sender<Result<String, String>>;

extern "C" {
    fn r3_notification(
        action: *const c_char,
        value: *const c_char,
        context: usize,
        callback: extern "C" fn(usize, i32, *const c_char),
        event: extern "C" fn(*const c_char),
    );
}

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C" fn complete(context: usize, status: i32, value: *const c_char) {
    // SAFETY: Swift calls us exactly once per request with the same boxed
    // sender and a UTF-8 string borrowed only for the duration of this call.
    let sender = unsafe { Box::from_raw(context as *mut Pending) };
    let message = unsafe { CStr::from_ptr(value) }
        .to_string_lossy()
        .into_owned();
    let _ = sender.send(if status == 0 {
        Ok(message)
    } else {
        Err(message)
    });
}

extern "C" fn notification_event(payload: *const c_char) {
    let Some(app) = APP.get() else { return };
    let payload = unsafe { CStr::from_ptr(payload) }.to_string_lossy();
    let Ok(value) = serde_json::from_str::<Value>(&payload) else {
        return;
    };
    let Some(id) = value
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_identifier(id))
    else {
        return;
    };
    let action = match value.get("action").and_then(Value::as_str) {
        Some("click") => "click",
        Some("dismiss") => "dismiss",
        _ => return,
    };
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if action == "click" {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    let id = serde_json::to_string(id).unwrap_or_else(|_| "\"\"".into());
    let script = format!(
        "window.dispatchEvent(new CustomEvent('r3-notification-event', {{ detail: {{ id: {id}, action: \"{action}\" }} }}))"
    );
    let _ = window.eval(script);
}

fn valid_identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'.' | b'_' | b'-'))
}

fn valid_title(value: &str) -> bool {
    !value.is_empty() && value.chars().count() <= 120 && !value.chars().any(|ch| ch.is_control())
}

fn show_payload(value: &str) -> Result<String, String> {
    if value.len() > 1024 {
        return Err("invalid".into());
    }
    let parsed: Value = serde_json::from_str(value).map_err(|_| "invalid".to_string())?;
    let id = parsed
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_identifier(id))
        .ok_or_else(|| "invalid".to_string())?;
    let title = parsed
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|title| valid_title(title))
        .ok_or_else(|| "invalid".to_string())?;
    // Drop everything except the opaque id and generic title so thread content cannot reach
    // Notification Center or the lock screen.
    serde_json::to_string(&json!({ "id": id, "title": title })).map_err(|_| "invalid".into())
}

fn badge_value(value: &str) -> Result<String, String> {
    let count: u32 = value.parse().map_err(|_| "invalid".to_string())?;
    if count > 2_147_483_647 {
        return Err("invalid".into());
    }
    Ok(count.to_string())
}

#[tauri::command]
pub async fn notification(
    app: AppHandle,
    window: tauri::WebviewWindow,
    action: String,
    value: String,
) -> Result<(), String> {
    if window.label() != "main" || !window.url().is_ok_and(|url| super::bundled(&url)) {
        return Err("denied".into());
    }
    let value = match action.as_str() {
        "prepare" | "request" => String::new(),
        "show" => show_payload(&value)?,
        "clear" => {
            if value == "*" || valid_identifier(&value) {
                value
            } else {
                return Err("invalid".into());
            }
        }
        "badge" => badge_value(&value)?,
        _ => return Err("unsupported".into()),
    };
    let _ = APP.set(app);
    let request = CString::new(action).map_err(|_| "unsupported")?;
    let value = CString::new(value).map_err(|_| "invalid")?;
    let (tx, rx): (Pending, _) = oneshot::channel();
    // SAFETY: Swift copies the action and value synchronously and owns tx until complete().
    unsafe {
        r3_notification(
            request.as_ptr(),
            value.as_ptr(),
            Box::into_raw(Box::new(tx)) as usize,
            complete,
            notification_event,
        )
    };
    rx.await.map_err(|_| "cancelled".to_string())?.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn show_payload_keeps_only_an_opaque_id_and_generic_title() {
        let payload = show_payload(
            r#"{"id":"tag-1","title":"Approval needed","body":"secret thread","thread":"secret"}"#,
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&payload).unwrap();
        assert_eq!(parsed, json!({ "id": "tag-1", "title": "Approval needed" }));
        assert!(!payload.contains("secret"));
        assert!(show_payload(r#"{"id":"tag 1","title":"Thread completed"}"#).is_err());
        assert!(show_payload(r#"{"id":"tag-1","title":""}"#).is_err());
    }

    #[test]
    fn validates_badges_and_clear_targets() {
        assert_eq!(badge_value("0").unwrap(), "0");
        assert_eq!(badge_value("12").unwrap(), "12");
        assert!(badge_value("-1").is_err());
        assert!(badge_value("2147483648").is_err());
        assert!(valid_identifier("thread-12.a_b"));
        assert!(!valid_identifier(""));
        assert!(!valid_identifier("a/b"));
        assert!(valid_title("Thread completed"));
        assert!(!valid_title("line\nbreak"));
    }
}
