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
/// - Converts Universal MIDI Packets (MIDI 1.0 and MIDI 2.0 channel voice) to
///   plain note on/off and control-change events for JavaScript.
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
    private let queue = DispatchQueue(label: "app.tandem.practice.midi")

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
    private let sessionLock = NSLock()
    private var sessionToken: UInt64 = 0
    private var acceptingEvents = false

    private static let timebaseInfo: mach_timebase_info_data_t = {
        var info = mach_timebase_info_data_t()
        mach_timebase_info(&info)
        return info
    }()

    deinit {
        stopClient()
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
        sessionLock.lock()
        sessionToken &+= 1
        acceptingEvents = true
        sessionLock.unlock()
    }

    private func endSession() {
        sessionLock.lock()
        sessionToken &+= 1
        acceptingEvents = false
        sessionLock.unlock()
    }

    private func currentSessionToken() -> UInt64? {
        sessionLock.lock()
        defer { sessionLock.unlock() }
        return acceptingEvents ? sessionToken : nil
    }

    private func isSessionActive(_ token: UInt64) -> Bool {
        sessionLock.lock()
        defer { sessionLock.unlock() }
        return acceptingEvents && sessionToken == token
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
    /// unknown hardware, then virtual loopback ports. Ties keep enumeration order.
    private func preferenceScore(_ source: SourceInfo) -> Int {
        let text = "\(source.manufacturer) \(source.name)".lowercased()
        let virtualMarkers = [
            "iac driver", "iac bus", "loopmidi", "loopbe", "midi through",
            "microsoft gs", "wavetable", "virtual",
        ]
        if virtualMarkers.contains(where: { text.contains($0) }) { return -1 }
        let pianoWords = [
            "piano", "keyboard", "keys", "usb-midi", "usb midi", "usbmidi",
            "klavier", "clavier",
        ]
        if pianoWords.contains(where: { text.contains($0) }) { return 2 }
        let pianoBrands = [
            "yamaha", "roland", "kawai", "casio", "korg", "nord", "clavia",
            "dexibell", "kurzweil", "alesis", "studiologic", "numa", "donner",
            "gewa", "dynatone", "medeli", "ringway", "williams",
        ]
        if pianoBrands.contains(where: { text.contains($0) }) { return 1 }
        return 0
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
        let packetCount = Int(eventList.pointee.numPackets)
        guard packetCount > 0 else { return }

        var events: [[String: Any]] = []
        var packet = eventList.pointee.packet
        for index in 0..<packetCount {
            // Each packet carries its own CoreMIDI timestamp. Packets that were
            // queued together keep their relative spacing instead of all being
            // stamped with the moment the read block ran.
            let packetHostTimeMs = Self.hostTimeMs(packet.timeStamp)
            let wordCount = min(Int(packet.wordCount), 64)
            withUnsafeBytes(of: &packet.words) { raw in
                let words = raw.bindMemory(to: UInt32.self)
                parse(words: words, count: wordCount, hostTimeMs: packetHostTimeMs, into: &events)
            }
            if index + 1 < packetCount {
                let next = withUnsafePointer(to: packet) { pointer in
                    MIDIEventPacketNext(pointer)
                }
                packet = next.pointee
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
        let nanos = Double(timestamp) * Double(info.numer) / Double(info.denom)
        return nanos / 1_000_000
    }

    private func parse(
        words: UnsafeBufferPointer<UInt32>,
        count: Int,
        hostTimeMs: Double,
        into events: inout [[String: Any]]
    ) {
        var index = 0
        while index < count {
            let word = words[index]
            let messageType = (word >> 28) & 0xF
            switch messageType {
            case 0x2:
                // MIDI 1.0 channel voice message in a 32-bit UMP.
                let status = UInt8((word >> 16) & 0xFF)
                let data1 = UInt8((word >> 8) & 0x7F)
                let data2 = UInt8(word & 0x7F)
                appendChannelVoice(
                    status: status,
                    data1: data1,
                    data2: data2,
                    hostTimeMs: hostTimeMs,
                    into: &events
                )
                index += 1
            case 0x4:
                // MIDI 2.0 channel voice message: two 32-bit words.
                guard index + 1 < count else {
                    index = count
                    continue
                }
                let status = UInt8((word >> 16) & 0xFF)
                let data1 = UInt8((word >> 8) & 0x7F)
                let kind = status & 0xF0
                if kind == 0x90 || kind == 0x80 || kind == 0xB0 {
                    let rawValue = (words[index + 1] >> 16) & 0xFFFF
                    var data2 = UInt8(min(127, Int(rawValue >> 9)))
                    // Preserve a very soft but real note-on after scaling to 7 bits.
                    if kind == 0x90 && rawValue > 0 && data2 == 0 { data2 = 1 }
                    appendChannelVoice(
                        status: status,
                        data1: data1,
                        data2: data2,
                        hostTimeMs: hostTimeMs,
                        into: &events
                    )
                }
                index += 2
            case 0x0, 0x1:
                // Utility and system messages are a single word; ignore them.
                index += 1
            default:
                // SysEx is not enabled and data messages are not requested;
                // stop parsing this packet rather than risk a misaligned read.
                index = count
            }
        }
    }

    private func appendChannelVoice(
        status: UInt8,
        data1: UInt8,
        data2: UInt8,
        hostTimeMs: Double,
        into events: inout [[String: Any]]
    ) {
        let kind = status & 0xF0
        let channel = Int(status & 0x0F) + 1
        switch kind {
        case 0x90 where data2 > 0:
            events.append([
                "type": "noteon",
                "note": Int(data1),
                "velocity": Int(data2),
                "channel": channel,
                "hostTimeMs": hostTimeMs,
            ])
        case 0x80, 0x90:
            // Note Off, plus Note On with velocity 0 shorthand.
            events.append([
                "type": "noteoff",
                "note": Int(data1),
                "velocity": kind == 0x90 ? 0 : Int(data2),
                "channel": channel,
                "hostTimeMs": hostTimeMs,
            ])
        case 0xB0:
            events.append([
                "type": "controlchange",
                "controller": Int(data1),
                "value": Int(data2),
                "channel": channel,
                "hostTimeMs": hostTimeMs,
            ])
        default:
            break
        }
    }
}
