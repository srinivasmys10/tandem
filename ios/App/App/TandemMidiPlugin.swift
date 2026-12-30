import Foundation
import CoreMIDI
import QuartzCore
import Capacitor

/// Local CoreMIDI bridge for Tandem (Stage 5).
///
/// Mirrors the browser `WebMidiInputService` contract so the web app does not
/// change: Tandem calls `start()`, listens for `midiEvent` / `devicesChanged`,
/// and can call `selectInput({ id })`.
///
/// - Opens a CoreMIDI client and a MIDI 1.0 protocol input port.
/// - Connects only the active source, preferring piano-named or piano-branded inputs.
/// - Re-enumerates on every `.msgSetupChanged` notification, so unplugging and
///   replugging the piano recovers without restarting the app.
/// - Converts incoming Universal MIDI Packets to plain note on/off and
///   control-change events for JavaScript. The port negotiates MIDI 1.0;
///   the MIDI 2.0 channel-voice decoding path is unit-tested forward
///   compatibility, not a negotiated MIDI 2.0 connection.
@objc(TandemMidiPlugin)
public class TandemMidiPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TandemMidiPlugin"
    public let jsName = "TandemMidi"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getInputs", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "selectInput", returnType: CAPPluginReturnPromise),
    ]

    private struct SourceInfo {
        let endpoint: MIDIEndpointRef
        let id: String
        let name: String
        let manufacturer: String
    }

    /// Serialises all CoreMIDI state. The MIDI read block never touches this
    /// queue; it only parses packets and hops to the main queue to notify JS.
    private static let queueKey = DispatchSpecificKey<UInt8>()

    private static let midiQueue: DispatchQueue = {
        let queue = DispatchQueue(label: "app.tandem.practice.midi")
        queue.setSpecific(key: TandemMidiPlugin.queueKey, value: 1)
        return queue
    }()

    private var queue: DispatchQueue { Self.midiQueue }

    private var client = MIDIClientRef()
    private var inputPort = MIDIPortRef()
    private var isRunning = false
    private var sources: [SourceInfo] = []
    private var activeEndpoint: MIDIEndpointRef = 0
    private var activeId: String?
    private var manualId: String?

    /// Guards session identity without touching `queue` from CoreMIDI's read
    /// thread. Every start/stop bumps the token so delayed main-queue deliveries
    /// from an older session are discarded.
    private let sessionGate = MidiSessionGate()

    private static let timebaseInfo: mach_timebase_info_data_t = {
        var info = mach_timebase_info_data_t()
        mach_timebase_info(&info)
        return info
    }()

    deinit {
        // CoreMIDI state is confined to `queue`. Tear down there unless ARC
        // already released the last reference on the queue itself, where a
        // synchronous dispatch would deadlock.
        if DispatchQueue.getSpecific(key: TandemMidiPlugin.queueKey) != nil {
            stopClient()
        } else {
            queue.sync {
                stopClient()
            }
        }
    }

    // MARK: - Plugin methods

    @objc func start(_ call: CAPPluginCall) {
        let payload: [String: Any] = queue.sync {
            if !isRunning && !startClient() {
                return ["inputs": [], "activeInputId": "", "error": "CoreMIDI could not be started."]
            }
            refreshSources()
            return devicesPayload()
        }
        call.resolve(payload)
    }

    @objc func stop(_ call: CAPPluginCall) {
        queue.sync {
            stopClient()
        }
        call.resolve()
    }

    @objc func getInputs(_ call: CAPPluginCall) {
        let payload: [String: Any] = queue.sync {
            if isRunning {
                refreshSources()
            }
            return devicesPayload()
        }
        call.resolve(payload)
    }

    @objc func selectInput(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else {
            call.reject("Missing MIDI input id")
            return
        }
        let payload: [String: Any] = queue.sync {
            guard isRunning else { return devicesPayload() }
            refreshSources()
            guard sources.contains(where: { $0.id == id }) else { return devicesPayload() }
            manualId = id
            refreshSources()
            return devicesPayload()
        }
        call.resolve(payload)
    }

    // MARK: - CoreMIDI lifecycle (call on `queue`)

    @discardableResult
    private func startClient() -> Bool {
        var newClient = MIDIClientRef()
        let clientStatus = MIDIClientCreateWithBlock("app.tandem.practice" as CFString, &newClient) { [weak self] notification in
            guard notification.pointee.messageID == .msgSetupChanged else { return }
            guard let self else { return }
            self.queue.async {
                guard self.isRunning else { return }
                self.refreshSources()
                let payload = self.devicesPayload()
                guard let token = self.currentSessionToken() else { return }
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.isSessionActive(token) else { return }
                    self.notifyListeners("devicesChanged", data: payload)
                }
            }
        }
        guard clientStatus == noErr else {
            CAPLog.print("TandemMidi: MIDIClientCreateWithBlock failed (\(clientStatus))")
            return false
        }

        var newPort = MIDIPortRef()
        let portStatus = MIDIInputPortCreateWithProtocol(
            newClient,
            "Tandem Input" as CFString,
            ._1_0,
            &newPort
        ) { [weak self] eventList, _ in
            self?.handleEventList(eventList)
        }
        guard portStatus == noErr else {
            MIDIClientDispose(newClient)
            CAPLog.print("TandemMidi: MIDIInputPortCreateWithProtocol failed (\(portStatus))")
            return false
        }

        client = newClient
        inputPort = newPort
        isRunning = true
        activeEndpoint = 0
        activeId = nil
        beginSession()
        return true
    }

    private func stopClient() {
        endSession()
        if activeEndpoint != 0 && inputPort != 0 {
            MIDIPortDisconnectSource(inputPort, activeEndpoint)
        }
        activeEndpoint = 0
        activeId = nil
        sources = []
        if inputPort != 0 {
            MIDIPortDispose(inputPort)
            inputPort = 0
        }
        if client != 0 {
            MIDIClientDispose(client)
            client = 0
        }
        isRunning = false
    }

    private func beginSession() {
        sessionGate.begin()
    }

    private func endSession() {
        sessionGate.end()
    }

    private func currentSessionToken() -> UInt64? {
        sessionGate.currentToken()
    }

    private func isSessionActive(_ token: UInt64) -> Bool {
        sessionGate.isActive(token)
    }

    /// Re-enumerates sources and connects the best candidate.
    private func refreshSources() {
        guard isRunning else { return }
        let found = enumerateSources()
        sources = found
        let present = Set(found.map { $0.id })

        var next: SourceInfo?
        // A manual choice wins as soon as it is present again, even if an
        // automatic fallback took over while it was unplugged.
        if let manual = manualId, present.contains(manual) {
            next = found.first { $0.id == manual }
        } else if let current = activeId, present.contains(current) {
            next = found.first { $0.id == current }
        } else if !found.isEmpty {
            var bestIndex = 0
            var bestScore = preferenceScore(found[0])
            for index in 1..<found.count {
                let score = preferenceScore(found[index])
                if score > bestScore {
                    bestIndex = index
                    bestScore = score
                }
            }
            next = found[bestIndex]
        }

        let nextEndpoint = next?.endpoint ?? 0
        if nextEndpoint != activeEndpoint {
            if activeEndpoint != 0 {
                MIDIPortDisconnectSource(inputPort, activeEndpoint)
            }
            if nextEndpoint != 0 {
                let status = MIDIPortConnectSource(inputPort, nextEndpoint, nil)
                if status != noErr {
                    CAPLog.print("TandemMidi: MIDIPortConnectSource failed (\(status))")
                    activeEndpoint = 0
                    activeId = nil
                    return
                }
            }
            activeEndpoint = nextEndpoint
        }
        activeId = next?.id
    }

    private func enumerateSources() -> [SourceInfo] {
        var list: [SourceInfo] = []
        let count = MIDIGetNumberOfSources()
        guard count > 0 else { return list }
        for index in 0..<count {
            let endpoint = MIDIGetSource(index)
            if endpoint == 0 { continue }
            // Skip endpoints a driver has marked offline / missing.
            if intProperty(endpoint, kMIDIPropertyOffline) != 0 { continue }

            var name = stringProperty(endpoint, kMIDIPropertyDisplayName)
            if name.isEmpty { name = stringProperty(endpoint, kMIDIPropertyName) }
            if name.isEmpty { name = "MIDI input \(index + 1)" }
            let manufacturer = stringProperty(endpoint, kMIDIPropertyManufacturer)
            let uniqueId = intProperty(endpoint, kMIDIPropertyUniqueID)
            // Endpoint refs are stable while the endpoint exists, so drop the
            // enumerating index (which shifts when other devices come and go).
            let id = uniqueId != 0 ? "coremidi-\(uniqueId)" : "coremidi-ep-\(endpoint)"
            list.append(SourceInfo(endpoint: endpoint, id: id, name: name, manufacturer: manufacturer))
        }
        return list
    }

    /// Kinds of input, most preferred first: piano names, digital-piano brands,
    /// unknown hardware, then virtual loopback ports. Shared with the browser
    /// ranking through MidiCore so word-boundary rules stay identical.
    private func preferenceScore(_ source: SourceInfo) -> Int {
        MidiInputRanking.preferenceScore(
            name: source.name,
            manufacturer: source.manufacturer
        )
    }

    private func devicesPayload() -> [String: Any] {
        let inputs: [[String: Any]] = sources.map { source in
            [
                "id": source.id,
                "name": source.name,
                "manufacturer": source.manufacturer,
                "connected": true,
            ]
        }
        return [
            "inputs": inputs,
            "activeInputId": activeId ?? "",
        ]
    }

    private func intProperty(_ object: MIDIObjectRef, _ key: CFString) -> Int32 {
        var value: Int32 = 0
        let status = MIDIObjectGetIntegerProperty(object, key, &value)
        return status == noErr ? value : 0
    }

    private func stringProperty(_ object: MIDIObjectRef, _ key: CFString) -> String {
        var value: Unmanaged<CFString>?
        let status = MIDIObjectGetStringProperty(object, key, &value)
        guard status == noErr, let string = value?.takeRetainedValue() else { return "" }
        return (string as String).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: - Incoming MIDI (called on CoreMIDI's read thread)

    private func handleEventList(_ eventList: UnsafePointer<MIDIEventList>) {
        guard let token = currentSessionToken() else { return }
        guard eventList.pointee.numPackets > 0 else { return }

        var events: [[String: Any]] = []
        // Walk the original event list, not a copy of its first packet: packets
        // are variable-length and MIDIEventPacketNext must stay in the list's
        // memory when several packets arrive together.
        for packetPointer in eventList.unsafeSequence() {
            let packet = packetPointer.pointee
            // Each packet carries its own CoreMIDI timestamp. Packets that were
            // queued together keep their relative spacing instead of all being
            // stamped with the moment the read block ran.
            let packetHostTimeMs = Self.hostTimeMs(packet.timeStamp)
            let wordCount = min(Int(packet.wordCount), 64)
            withUnsafeBytes(of: packet.words) { raw in
                let words = raw.bindMemory(to: UInt32.self)
                let decoded = MidiUmpDecoder.decode(
                    words: words,
                    count: wordCount,
                    hostTimeMs: packetHostTimeMs
                )
                events.append(contentsOf: decoded.map(\.payload))
            }
        }

        guard !events.isEmpty else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, self.isSessionActive(token) else { return }
            for event in events {
                self.notifyListeners("midiEvent", data: event)
            }
        }
    }

    private static func hostTimeMs(_ timestamp: UInt64) -> Double {
        guard timestamp != 0 else { return CACurrentMediaTime() * 1000 }
        let info = timebaseInfo
        return MidiHostClock.milliseconds(
            fromHostTicks: timestamp,
            numer: info.numer,
            denom: info.denom
        )
    }
}
