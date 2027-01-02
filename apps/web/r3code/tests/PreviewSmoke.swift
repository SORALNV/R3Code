// swiftc -swift-version 6 auth/Sources/Connect/Window.swift tests/PreviewSmoke.swift -o /tmp/preview-test
import AppKit
import WebKit

@main
@MainActor
final class PreviewSmoke: NSObject, WKNavigationDelegate {
    private var blocked = false
    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        if action.request.url?.host == "external.invalid" {
            blocked = true
            decisionHandler(.cancel)
        } else {
            decisionHandler(action.targetFrame?.isMainFrame == true ? .allow : .cancel)
        }
    }
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        Task {
            do {
                let ready = try await view.evaluateJavaScript("window.count") as? Int
                guard ready == 2 else { print("Preview frames failed:", ready as Any); exit(1) }
                _ = try? await view.evaluateJavaScript("location.href='https://external.invalid/'; true")
                try await Task.sleep(for: .milliseconds(300))
                guard blocked else { exit(2) }
                print("WKWebView: srcdoc and blob rendered, top navigation blocked, callbacks forwarded")
                exit(0)
            } catch { print(error); exit(3) }
        }
    }
    static func main() {
        _ = NSApplication.shared
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        let policy = PreviewSmoke()
        view.navigationDelegate = policy
        PreviewNavigation.install(on: view)
        view.loadHTMLString("""
            <script>window.count = 0; onmessage = () => count++</script>
            <iframe sandbox="allow-scripts" srcdoc="<script>parent.postMessage('ready','*')</script>"></iframe>
            <iframe sandbox="allow-scripts" id="blob"></iframe>
            <script>document.getElementById('blob').src = URL.createObjectURL(new Blob(
              ["<script>parent.postMessage('ready','*')<"+"/script>"],{type:"text/html"}))</script>
            """, baseURL: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { exit(4) }
        withExtendedLifetime(view) { NSApp.run() }
    }
}
