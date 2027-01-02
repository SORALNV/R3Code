import AppKit
import Foundation
import UserNotifications

public typealias NotificationEvent = @convention(c) @Sendable (UnsafePointer<CChar>) -> Void

private enum NotificationFailure: Error { case denied, invalid, unavailable }

private final class NotificationSink: @unchecked Sendable {
    private let lock = NSLock()
    private var event: NotificationEvent?

    func set(_ event: @escaping NotificationEvent) {
        lock.withLock { self.event = event }
    }

    func send(_ payload: String) {
        let event = lock.withLock { self.event }
        guard let event else { return }
        payload.withCString { event($0) }
    }
}

private final class NotificationDelegate: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    private let sink: NotificationSink

    init(sink: NotificationSink) {
        self.sink = sink
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        defer { completionHandler() }
        let action: String
        switch response.actionIdentifier {
        case UNNotificationDefaultActionIdentifier:
            action = "click"
        case UNNotificationDismissActionIdentifier:
            action = "dismiss"
        default:
            return
        }
        let id = response.notification.request.identifier
        if let data = try? JSONSerialization.data(withJSONObject: ["id": id, "action": action]),
           let payload = String(data: data, encoding: .utf8) {
            sink.send(payload)
        }
        if action == "click" {
            center.removeDeliveredNotifications(withIdentifiers: [id])
            Task { @MainActor in
                NSApplication.shared.activate()
            }
        }
    }
}

@MainActor
private enum NativeNotifications {
    private static let categoryIdentifier = "r3code.thread"
    private static let sink = NotificationSink()
    private static let delegate = NotificationDelegate(sink: sink)
    private static var prepared = false

    static func run(
        _ action: String,
        _ value: String,
        event: @escaping NotificationEvent
    ) async throws -> String {
        guard Bundle.main.bundleIdentifier != nil else { throw NotificationFailure.unavailable }
        sink.set(event)
        prepare()
        switch action {
        case "prepare":
            return ""
        case "request":
            _ = try await requestPermission()
            return ""
        case "show":
            try await show(value)
            return ""
        case "clear":
            try clear(value)
            return ""
        case "badge":
            try setBadge(value)
            return ""
        default:
            throw NotificationFailure.invalid
        }
    }

    private static func prepare() {
        guard !prepared else { return }
        prepared = true
        let center = UNUserNotificationCenter.current()
        center.delegate = delegate
        center.setNotificationCategories([
            UNNotificationCategory(
                identifier: categoryIdentifier,
                actions: [],
                intentIdentifiers: [],
                options: [.customDismissAction]
            )
        ])
    }

    private static func requestPermission() async throws -> String {
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional:
            return "granted"
        case .denied:
            throw NotificationFailure.denied
        case .notDetermined:
            let granted = try await center.requestAuthorization(options: [.alert, .badge])
            guard granted else { throw NotificationFailure.denied }
            return "granted"
        @unknown default:
            throw NotificationFailure.unavailable
        }
    }

    private static func show(_ value: String) async throws {
        guard let data = value.data(using: .utf8),
              let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let id = object["id"] as? String, validIdentifier(id),
              let rawTitle = object["title"] as? String
        else { throw NotificationFailure.invalid }
        let title = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard validTitle(title) else { throw NotificationFailure.invalid }
        _ = try await requestPermission()
        let content = UNMutableNotificationContent()
        // Only the generic alert title is shown; thread titles and request text never reach Notification Center.
        content.title = title
        content.body = ""
        content.sound = nil
        content.categoryIdentifier = categoryIdentifier
        let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
        do {
            try await UNUserNotificationCenter.current().add(request)
        } catch {
            throw NotificationFailure.unavailable
        }
    }

    private static func clear(_ value: String) throws {
        let center = UNUserNotificationCenter.current()
        if value == "*" {
            center.removeAllDeliveredNotifications()
            center.removeAllPendingNotificationRequests()
            return
        }
        guard validIdentifier(value) else { throw NotificationFailure.invalid }
        center.removeDeliveredNotifications(withIdentifiers: [value])
        center.removePendingNotificationRequests(withIdentifiers: [value])
    }

    private static func setBadge(_ value: String) throws {
        guard let count = Int(value), count >= 0, count <= 2_147_483_647 else {
            throw NotificationFailure.invalid
        }
        let dock = NSApplication.shared.dockTile
        dock.showsApplicationBadge = true
        dock.badgeLabel = count > 0 ? String(count) : nil
        dock.display()
    }

    private static func validIdentifier(_ value: String) -> Bool {
        !value.isEmpty && value.utf8.count <= 128 && value.utf8.allSatisfy { byte in
            (byte >= 48 && byte <= 57) || (byte >= 65 && byte <= 90) || (byte >= 97 && byte <= 122)
                || byte == 46 || byte == 95 || byte == 45
        }
    }

    private static func validTitle(_ value: String) -> Bool {
        !value.isEmpty && value.count <= 120
            && !value.unicodeScalars.contains { $0.value < 32 || $0.value == 127 }
    }
}

@_cdecl("r3_notification")
public func notification(
    _ action: UnsafePointer<CChar>,
    _ value: UnsafePointer<CChar>,
    _ context: UInt,
    _ reply: @escaping Reply,
    _ event: @escaping NotificationEvent
) {
    let action = String(cString: action)
    let value = String(cString: value)
    Task { @MainActor in
        do {
            let result = try await NativeNotifications.run(action, value, event: event)
            result.withCString { reply(context, 0, $0) }
        } catch NotificationFailure.denied {
            reply(context, 1, "denied")
        } catch NotificationFailure.invalid {
            reply(context, 1, "invalid")
        } catch {
            // Never forward system details that may contain personal data.
            reply(context, 1, "unavailable")
        }
    }
}
