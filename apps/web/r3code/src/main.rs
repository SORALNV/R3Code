mod auth;
mod notifications;
mod speech;
mod updater;

use std::{borrow::Cow, path::PathBuf};
use tauri::{
    menu::{Menu, MenuItemBuilder, SubmenuBuilder},
    utils::assets::{AssetKey, AssetsIter, CspHash},
    webview::{DownloadEvent, NewWindowResponse},
    window::{Effect, EffectState, EffectsBuilder},
    Assets, Manager, Url, WebviewUrl, WebviewWindowBuilder, Wry,
};

// Serve the signed Resources directory without starting a loopback HTTP server.
// This is also a standalone Custom Frontend folder for the official desktop app.
struct Frontend(PathBuf);
impl Assets<Wry> for Frontend {
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        let relative = key.as_ref().strip_prefix('/')?;
        let file = self.0.join(relative).canonicalize().ok()?;
        if !file.starts_with(&self.0) || !file.is_file() {
            return None;
        }
        std::fs::read(file).ok().map(Cow::Owned)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

fn bundled(url: &Url) -> bool {
    url.scheme() == "tauri" && url.host_str() == Some("localhost") && url.port().is_none()
}

extern "C" {
    fn r3_prepare_window(view: *mut std::ffi::c_void);
}

fn main() {
    let resources = std::env::current_exe()
        .expect("app path")
        .parent()
        .unwrap()
        .join("../Resources/Frontend")
        .canonicalize()
        .expect("missing Frontend");
    let mut context = tauri::generate_context!();
    context.set_assets(Box::new(Frontend(resources)));
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .menu(|app| {
            let menu = Menu::default(app)?;
            let shortcut = |id: &str, title: &str, key: &str| {
                MenuItemBuilder::with_id(id, title)
                    .accelerator(key)
                    .build(app)
            };
            let connection = SubmenuBuilder::new(app, "Connection")
                .text("environments", "Manage Environments…")
                .text("account", "T3 Connect Account…")
                .separator()
                .text("web", "Open Official Web App in Browser")
                .separator()
                .item(&shortcut("settings", "Settings…", "CmdOrCtrl+,")?)
                .text("updates", "Check for Updates…")
                .item(&shortcut("reload", "Reload R3Code", "CmdOrCtrl+R")?)
                .item(&shortcut("zoom-in", "Zoom In", "CmdOrCtrl+=")?)
                .item(&shortcut("zoom-out", "Zoom Out", "CmdOrCtrl+-")?)
                .item(&shortcut("zoom-reset", "Actual Size", "CmdOrCtrl+0")?)
                .build()?;
            menu.insert(&connection, 2)?;
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if let Some(view) = app.get_webview_window("main") {
                match event.id().as_ref() {
                    "web" => {
                        let _ = open::that("https://app.t3.codes/");
                    }
                    "reload" => {
                        let _ = view.reload();
                    }
                    "settings" => {
                        let _ = view.eval("window.dispatchEvent(new Event('r3-settings'))");
                    }
                    "updates" => {
                        let _ = view.eval("window.dispatchEvent(new Event('r3-check-update'))");
                    }
                    id @ ("zoom-in" | "zoom-out" | "zoom-reset") => {
                        let zoom = app.state::<std::sync::Mutex<i32>>();
                        let mut level = zoom.lock().unwrap();
                        *level = match id {
                            "zoom-in" => (*level + 1).min(20),
                            "zoom-out" => (*level - 1).max(6),
                            _ => 10,
                        };
                        let _ = view.set_zoom(f64::from(*level) / 10.);
                    }
                    "account" => {
                        let _ = view.eval("window.r3code?.menu('account')");
                    }
                    "environments" => {
                        let _ = view.eval("window.r3code?.menu('environments')");
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            auth::connect,
            speech::speech,
            speech::transcribe,
            updater::r3_update,
            notifications::notification,
            open_editor,
            open_settings,
            open_external
        ])
        .setup(|app| {
            app.manage(updater::UpdaterHandle::new(app.handle()));
            app.manage(std::sync::Mutex::new(10_i32));
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("R3Code · Unofficial remote client")
                    .inner_size(1220., 820.)
                    .min_inner_size(640., 460.)
                    .disable_drag_drop_handler()
                    .transparent(true)
                    .effects(
                        EffectsBuilder::new()
                            // The sidebar material is the bright frosted glass the
                            // under-window background never shows.
                            .effect(Effect::Sidebar)
                            .state(EffectState::Active)
                            .build(),
                    )
                    .initialization_script(include_str!(concat!(env!("OUT_DIR"), "/bridge.js")))
                    .on_navigation(bundled)
                    // WKWebView cancels <a download> without an explicit handler.
                    // Limit this to exports generated by the local frontend.
                    .on_download(|view, event| match event {
                        DownloadEvent::Requested { url, destination } => {
                            url.scheme() == "blob"
                                && url.path().starts_with("tauri://localhost/")
                                && view.path().download_dir().is_ok_and(|dir| {
                                    destination.parent() == Some(dir.as_path())
                                        && !destination.exists()
                                })
                        }
                        _ => true,
                    })
                    .on_new_window(|url, _| {
                        if web_link(&url) {
                            let _ = open::that(url.as_str());
                        }
                        NewWindowResponse::Deny
                    })
                    .build()?;
            window.with_webview(|webview| {
                // SAFETY: Tauri supplies its live WKWebView on the main thread. Swift
                // borrows it only during this call and installs the navigation delegate.
                unsafe { r3_prepare_window(webview.inner()) }
            })?;
            window.on_window_event({
                let window = window.clone();
                move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            });
            Ok(())
        })
        .build(context)
        .expect("could not launch R3Code")
        .run(|app, event| {
            if let tauri::RunEvent::Reopen { .. } = event {
                if let Some(view) = app.get_webview_window("main") {
                    let _ = view.show();
                    let _ = view.unminimize();
                    let _ = view.set_focus();
                }
            }
        });
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|error| error.to_string())?;
    if !web_link(&parsed) {
        return Err("Only http and https links can be opened.".into());
    }
    open::that(parsed.as_str()).map_err(|error| error.to_string())
}

fn web_link(url: &Url) -> bool {
    matches!(url.scheme(), "https" | "http")
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
}

fn remote_editor(url: &Url) -> bool {
    if !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    match (url.scheme(), url.host_str()) {
        ("cursor" | "vscode" | "vscode-insiders" | "vscodium", Some("vscode-remote")) => {
            url.path().starts_with("/ssh-remote+")
                && matches!(url.query(), None | Some("windowId=_blank"))
        }
        ("zed", Some("ssh")) => url.path().len() > 1 && url.query().is_none(),
        ("jetbrains", Some("gateway")) => url.path() == "/ssh/environment" && url.query().is_some(),
        _ => false,
    }
}

#[tauri::command]
fn open_editor(url: String) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|error| error.to_string())?;
    if !remote_editor(&parsed) {
        return Err("Unsupported remote editor link".into());
    }
    open::that(parsed.as_str()).map_err(|error| error.to_string())
}

#[tauri::command]
fn open_settings() -> Result<(), String> {
    open::that("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_the_bundled_origin_is_trusted() {
        assert!(bundled(&Url::parse("tauri://localhost/settings").unwrap()));
        for url in [
            "https://localhost",
            "tauri://localhost.example",
            "tauri://localhost:81",
            "file:///tmp/",
        ] {
            assert!(!bundled(&Url::parse(url).unwrap()));
        }
    }

    #[test]
    fn separate_web_and_editor_links() {
        assert!(web_link(
            &Url::parse("http://localhost:8080/login").unwrap()
        ));
        assert!(remote_editor(
            &Url::parse("vscode://vscode-remote/ssh-remote+studio/src:1:1").unwrap()
        ));
        for url in [
            "file:///tmp",
            "javascript:alert(1)",
            "vscode://file/tmp",
            "vscode://extension/foo",
            "https://user@site.com",
            "about:blank",
        ] {
            let url = Url::parse(url).unwrap();
            assert!(!web_link(&url) && !remote_editor(&url));
        }
    }

    #[test]
    fn assets_cannot_leave_the_frontend() {
        let assets = Frontend(std::fs::canonicalize("src").unwrap());
        assert!(assets.get(&"main.rs".into()).is_some());
        assert!(assets.get(&"../Cargo.toml".into()).is_none());
        assert!(assets.get(&"/".into()).is_none());
    }
}
