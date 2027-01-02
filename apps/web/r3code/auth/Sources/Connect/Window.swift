import AppKit
import WebKit

// Wry passes a URL without frame metadata to on_navigation. Keep its delegate for all
// top-level actions (including downloads), response handling and lifecycle callbacks.
@MainActor
final class PreviewNavigation: NSObject, WKNavigationDelegate {
    private let original: WKNavigationDelegate
    private static var installed: PreviewNavigation?

    init(_ original: WKNavigationDelegate) { self.original = original }

    nonisolated override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || MainActor.assumeIsolated { original.responds(to: selector) }
    }

    nonisolated override func forwardingTarget(for selector: Selector!) -> Any? {
        MainActor.assumeIsolated { original }
    }

    static func install(on view: WKWebView) {
        guard let delegate = view.navigationDelegate, !(delegate is PreviewNavigation) else { return }
        let proxy = PreviewNavigation(delegate)
        installed = proxy // WKWebView holds its delegate weakly. R3Code has one main view.
        view.navigationDelegate = proxy
    }

    static func preview(_ url: URL) -> Bool {
        let value = url.absoluteString
        return value == "about:srcdoc" || value == "about:blank"
            || value.hasPrefix("blob:tauri://localhost/") || value.hasPrefix("blob:null/")
            || (url.scheme == "https" && url.host != nil && url.user == nil && url.password == nil)
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        if let target = action.targetFrame, !target.isMainFrame {
            // Only the bundled UI can create sandboxed previews. An embedded document may
            // not navigate a sibling or the app, or request privileged local resources.
            guard action.sourceFrame.isMainFrame, let url = action.request.url,
                  Self.preview(url), !action.shouldPerformDownload else {
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
            return
        }
        guard action.sourceFrame.isMainFrame else {
            decisionHandler(.cancel)
            return
        }
        if original.webView?(view, decidePolicyFor: action, decisionHandler: decisionHandler) == nil {
            decisionHandler(.cancel)
        }
    }
}

@MainActor
@_cdecl("r3_prepare_window")
public func prepareWindow(_ raw: UnsafeMutableRawPointer) {
    MainActor.assumeIsolated {
        let view = Unmanaged<WKWebView>.fromOpaque(raw).takeUnretainedValue()
        PreviewNavigation.install(on: view)
        if let window = view.window {
            window.setFrameAutosaveName("R3Code.Main")
            if let screen = window.screen ?? NSScreen.main {
                window.setFrame(window.constrainFrameRect(window.frame, to: screen), display: true)
            }
        }
    }
}
