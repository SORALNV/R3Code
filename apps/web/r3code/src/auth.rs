use std::ffi::{c_char, CStr, CString};
use tokio::sync::oneshot;

type Response = Result<String, String>;
type Pending = oneshot::Sender<Response>;

extern "C" {
    fn r3_auth(
        action: *const c_char,
        context: usize,
        callback: extern "C" fn(usize, i32, *const c_char),
    );
}

extern "C" fn complete(context: usize, status: i32, value: *const c_char) {
    // SAFETY: Connect calls us exactly once per request with the same boxed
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

#[tauri::command]
pub async fn connect(window: tauri::WebviewWindow, action: String) -> Response {
    if window.label() != "main" || !window.url().is_ok_and(|url| super::bundled(&url)) {
        return Err("denied".into());
    }
    let valid_token = action.strip_prefix("token:user_").is_some_and(|id| {
        !id.is_empty() && id.len() < 128 && id.bytes().all(|ch| ch.is_ascii_alphanumeric())
    });
    let valid_proof = action.strip_prefix("proof:sign:").is_some_and(|input| {
        input.len() <= 8192
            && input
                .bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'.' | b'_' | b'-'))
    });
    if !valid_token
        && !valid_proof
        && !matches!(
            action.as_str(),
            "restore" | "login" | "logout" | "proof:existing" | "proof:create"
        )
    {
        return Err("unsupported".into());
    }
    let request = CString::new(action).map_err(|_| "unsupported")?;
    let (tx, rx) = oneshot::channel();
    // SAFETY: Swift copies the action synchronously and owns tx until complete().
    unsafe {
        r3_auth(
            request.as_ptr(),
            Box::into_raw(Box::new(tx)) as usize,
            complete,
        )
    };
    rx.await.map_err(|_| "cancelled")?
}
