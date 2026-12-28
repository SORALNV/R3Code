import CryptoKit
import Foundation

// The handle is encrypted by this Mac's Secure Enclave. Never export a private
// key to WebKit or tie its persistence to the hash of an ad-hoc app signature.
enum DeviceProof {
    private typealias Key = SecureEnclave.P256.Signing.PrivateKey
    private enum Failure: Error { case invalid }

    private static func load(_ file: URL, create: Bool) throws -> Key? {
        let manager = FileManager.default
        if !manager.fileExists(atPath: file.path) {
            guard create else { return nil }
            try manager.createDirectory(at: file.deletingLastPathComponent(),
                                        withIntermediateDirectories: true,
                                        attributes: [.posixPermissions: 0o700])
            let handle = try Key().dataRepresentation
            do {
                try handle.write(to: file, options: .withoutOverwriting)
            } catch CocoaError.fileWriteFileExists {
                // A concurrent first launch won. Both clients must use its key.
            }
        }
        return try Key(dataRepresentation: Data(contentsOf: file))
    }

    static func run(_ action: String, directory: URL) throws -> String {
        let file = directory.appendingPathComponent("proof-v1")
        guard let key = try load(file, create: action == "proof:create") else {
            guard action == "proof:existing" else { throw Failure.invalid }
            return ""
        }
        let point = key.publicKey.rawRepresentation
        if action == "proof:create" || action == "proof:existing" {
            return point.base64EncodedString()
        }
        guard action.hasPrefix("proof:sign:") else { throw Failure.invalid }
        let input = action.dropFirst("proof:sign:".count)
        let parts = input.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[1].isEmpty,
              let header = try JSONSerialization.jsonObject(with: decode(parts[0])) as? [String: Any],
              header["typ"] as? String == "dpop+jwt", header["alg"] as? String == "ES256",
              let jwk = header["jwk"] as? [String: String],
              jwk["kty"] == "EC", jwk["crv"] == "P-256",
              let x = jwk["x"], let y = jwk["y"],
              try decode(x[...]) == point.prefix(32), try decode(y[...]) == point.suffix(32)
        else { throw Failure.invalid }
        return try key.signature(for: Data(input.utf8)).rawRepresentation.base64EncodedString()
    }

    private static func decode(_ segment: Substring) throws -> Data {
        let base64 = segment.replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let padding = String(repeating: "=", count: (4 - base64.utf8.count % 4) % 4)
        guard let data = Data(base64Encoded: base64 + padding) else { throw Failure.invalid }
        return data
    }
}
