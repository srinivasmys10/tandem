import SwiftUI
import Capacitor

/// Capacitor's stock bridge view controller, with Tandem's local CoreMIDI
/// plugin registered before the web view loads. Keeping this in the app target
/// means `npx cap sync ios` never has to know about the plugin.
class TandemBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(TandemMidiPlugin())
        bridge?.registerPluginInstance(TandemBackupPlugin())
    }
}

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        TandemBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
