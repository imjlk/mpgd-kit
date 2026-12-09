// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "MpgdCapacitorGameServices",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "MpgdCapacitorGameServices",
            targets: ["MpgdCapacitorGameServices"])
    ],
    dependencies: [
        // Matches the npm peer (^8.5.1 || ^9.0.0). A Capacitor 8 shell pins
        // capacitor-swift-pm exactly; from Capacitor 9 `cap sync` replaces this
        // dependency with the app's own Capacitor source package.
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", "8.5.1"..<"10.0.0")
    ],
    targets: [
        .target(
            name: "MpgdCapacitorGameServices",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm")
            ],
            path: "ios/Sources/CapacitorGameServices",
            resources: [.process("PrivacyInfo.xcprivacy")])
    ]
)
