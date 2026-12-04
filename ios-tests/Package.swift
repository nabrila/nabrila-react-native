// swift-tools-version: 5.9

import PackageDescription

// The Swift of the React Native module that needs no React and no UIKit, compiled with the shared
// core (packages/nabrila-native/ios), so both test suites run on a Mac with `swift test`: the
// module's own (the same cases as android/src/test) and the core's, unchanged. The target is named
// like the core's module so the core's tests compile as they are. Sources/, Tests/ and test/vectors
// hold links; the public mirror gets the files themselves. Nothing here ships: npm's `files` leaves
// the folder out and the podspec only takes ios/.
let package = Package(
    name: "NabrilaReactNativeTests",
    platforms: [
        .macOS("11.0")
    ],
    targets: [
        .target(name: "NabrilaCore"),
        .testTarget(
            name: "NabrilaCoreTests",
            dependencies: ["NabrilaCore"]
        ),
    ]
)
