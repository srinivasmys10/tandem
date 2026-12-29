import Foundation
import UIKit
import Capacitor

/// Native backup export for the iPad wrapper.
///
/// iOS web views cannot reliably trigger an anchor download. This plugin writes
/// the backup JSON to a temporary file and opens the system share sheet so the
/// user can save it to Files, AirDrop it, or send it elsewhere. The promise
/// resolves with `completed: false` when the sheet is dismissed without sharing,
/// so the web app never records an export that did not happen.
@objc(TandemBackupPlugin)
public class TandemBackupPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TandemBackupPlugin"
    public let jsName = "TandemBackup"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "shareBackup", returnType: CAPPluginReturnPromise),
    ]

    @objc func shareBackup(_ call: CAPPluginCall) {
        guard
            let filename = call.getString("filename"),
            let content = call.getString("content")
        else {
            call.reject("Missing backup filename or content")
            return
        }

        let safeName = (filename as NSString).lastPathComponent
        // A unique directory per export avoids clobbering a file that a
        // previous share sheet may still be reading, and lets cleanup remove
        // the whole export in one step.
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("tandem-backup-\(UUID().uuidString)", isDirectory: true)
        let url = directory.appendingPathComponent(safeName)
        let cleanup = {
            try? FileManager.default.removeItem(at: directory)
        }

        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try content.write(to: url, atomically: true, encoding: .utf8)
        } catch {
            cleanup()
            call.reject("Tandem couldn’t write the backup file.", "WRITE_FAILED", error)
            return
        }

        DispatchQueue.main.async { [weak self] in
            guard let self, let presenter = self.bridge?.viewController else {
                cleanup()
                call.reject("Tandem couldn’t open the share sheet.")
                return
            }

            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            if let popover = sheet.popoverPresentationController {
                // Required on iPad so the share sheet anchors to a view instead
                // of crashing with a missing popover source.
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(
                    x: presenter.view.bounds.midX,
                    y: presenter.view.bounds.midY,
                    width: 0,
                    height: 0
                )
                popover.permittedArrowDirections = []
            }
            sheet.completionWithItemsHandler = { _, completed, _, error in
                // The activity controller is done with the file (shared,
                // saved, or cancelled): remove the temporary backup copy now.
                cleanup()
                if let error {
                    call.reject("Tandem couldn’t share the backup file.", "SHARE_FAILED", error)
                    return
                }
                call.resolve(["completed": completed])
            }

            var top = presenter
            while let next = top.presentedViewController, !next.isBeingDismissed {
                top = next
            }
            top.present(sheet, animated: true)
        }
    }
}
