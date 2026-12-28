// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "Connect",
    platforms: [.macOS(.v14)],
    products: [.library(name: "Connect", type: .dynamic, targets: ["Connect"])],
    dependencies: [.package(url: "https://github.com/clerk/clerk-ios", exact: "1.8.2")],
    targets: [.target(name: "Connect", dependencies: [.product(name: "ClerkKit", package: "clerk-ios")])]
)
