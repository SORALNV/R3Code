import AppKit
import ClerkKit

// The SDK owns the client session in this app's Keychain namespace. The web
// client receives only its short-lived relay JWT, never an email or login code.
@MainActor
private enum Connect {
    static var clerk: Clerk?
    static var busy = false
    enum Failure: Error { case cancelled, incomplete, unavailable }

    static func prompt(_ message: String, secure: Bool = false) async throws -> String {
        let alert = NSAlert()
        alert.messageText = "R3Code · T3 Connect"
        alert.informativeText = message
        let frame = NSRect(x: 0, y: 0, width: 320, height: 26)
        let field: NSTextField = secure ? NSSecureTextField(frame: frame) : NSTextField(frame: frame)
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        alert.addButton(withTitle: secure ? "Verify" : "Send code")
        alert.addButton(withTitle: "Cancel")
        defer { field.stringValue = "" }
        guard let window = NSApp.keyWindow ?? NSApp.mainWindow else { throw Failure.cancelled }
        if secure { field.contentType = .oneTimeCode }
        let response = await alert.beginSheetModal(for: window)
        guard response == .alertFirstButtonReturn else { throw Failure.cancelled }
        let value = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { throw Failure.cancelled }
        return value
    }

    static func run(_ action: String) async throws -> String {
        let remembered = "r3.hasAccount"
        if action == "restore", !UserDefaults.standard.bool(forKey: remembered) { return "" }
        guard let key = Bundle.main.object(forInfoDictionaryKey: "R3ClerkKey") as? String,
              let template = Bundle.main.object(forInfoDictionaryKey: "R3Template") as? String
        else { throw Failure.unavailable }
        if clerk == nil {
            clerk = Clerk.configure(publishableKey: key, options: .init(telemetryEnabled: false))
        }
        guard let clerk else { throw Failure.unavailable }
        if action.hasPrefix("token:") {
            guard let user = clerk.user, action == "token:" + user.id,
                  let token = try await clerk.auth.getToken(.init(template: template, skipCache: true)),
                  clerk.user?.id == user.id else { throw Failure.incomplete }
            return token
        }
        guard !busy else { throw Failure.unavailable }
        busy = true
        defer { busy = false }
        if action == "logout" {
            do {
                try await clerk.auth.signOut()
            } catch {
                // ClerkKit signs out on device when the revoke request fails; finish that
                // explicit logout instead of restoring the same account on the next launch.
                guard clerk.user == nil else { throw error }
            }
            UserDefaults.standard.removeObject(forKey: remembered)
            return ""
        }
        if !clerk.isLoaded, clerk.environment == nil {
            try await clerk.refreshEnvironment()
        }
        if action == "restore" || clerk.user == nil {
            try await clerk.refreshClient()
        }
        if action == "restore" {
            guard let client = clerk.client else { throw Failure.unavailable }
            if clerk.user == nil {
                let active = client.activeSessions
                if let session =
                    active.first(where: { $0.id == client.lastActiveSessionId }) ?? active.first {
                    if clerk.session?.id != session.id {
                        try await clerk.auth.setActive(sessionId: session.id)
                    }
                } else {
                    UserDefaults.standard.removeObject(forKey: remembered)
                    return ""
                }
            }
        }
        if action == "login", clerk.user == nil {
            let email = try await prompt("Enter the email address of your existing T3 Connect account.")
            let attempt = try await clerk.auth.signInWithEmailCode(emailAddress: email)
            var result = try await attempt.verifyCode(prompt("Enter the code sent to your email.", secure: true))
            if result.status == .needsSecondFactor,
               result.supportedSecondFactors?.contains(where: { $0.strategy == .totp }) == true {
                result = try await result.verifyMfaCode(prompt("Enter your authenticator code.", secure: true), type: .totp)
            }
            guard result.status == .complete, let id = result.createdSessionId else { throw Failure.incomplete }
            if clerk.session?.id != id { try await clerk.auth.setActive(sessionId: id) }
        }
        guard clerk.user != nil else { throw Failure.unavailable }
        UserDefaults.standard.set(true, forKey: remembered)
        return clerk.user?.id ?? ""
    }
}

public typealias Reply = @convention(c) @Sendable (UInt, Int32, UnsafePointer<CChar>) -> Void

@_cdecl("r3_auth")
public func auth(_ request: UnsafePointer<CChar>, _ context: UInt, _ reply: @escaping Reply) {
    let action = String(cString: request)
    if action.hasPrefix("proof:") {
        Task.detached {
            do {
                let directory = URL.applicationSupportDirectory.appendingPathComponent("io.github.soralnv.r3code/Keys")
                let result = try DeviceProof.run(action, directory: directory)
                result.withCString { reply(context, 0, $0) }
            } catch {
                reply(context, 1, "proof-unavailable")
            }
        }
        return
    }
    Task { @MainActor in
        do {
            let result = try await Connect.run(action)
            result.withCString { reply(context, 0, $0) }
        } catch Connect.Failure.cancelled {
            reply(context, 0, "")
        } catch Connect.Failure.incomplete {
            reply(context, 1, "incomplete")
        } catch is URLError {
            reply(context, 1, "network")
        } catch {
            // Never forward provider responses, which may include personal data.
            reply(context, 1, "unavailable")
        }
    }
}
