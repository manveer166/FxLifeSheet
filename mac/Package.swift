// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "Sleeve",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "Sleeve",
            path: "Sources/Sleeve"
        )
    ]
)
