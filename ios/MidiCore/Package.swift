// swift-tools-version: 5.9
import PackageDescription

// Pure Swift MIDI conversion tested on macOS (`swift test`). These sources are
// also compiled directly into the iOS App target; keep them free of CoreMIDI,
// UIKit and Capacitor imports so both builds stay identical.
let package = Package(
    name: "MidiCore",
    platforms: [.macOS(.v13)],
    products: [
        .library(name: "MidiCore", targets: ["MidiCore"]),
    ],
    targets: [
        .target(name: "MidiCore"),
        .testTarget(name: "MidiCoreTests", dependencies: ["MidiCore"]),
    ]
)
