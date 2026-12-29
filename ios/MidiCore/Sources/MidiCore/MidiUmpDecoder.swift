import Foundation

/// One normalized MIDI message decoded from a Universal MIDI Packet stream.
/// Mirrors the browser adapter's event shape; `payload` is the dictionary sent
/// over the Capacitor bridge and its keys must match `CoreMidiNativeEvent` in
/// `src/midi/coreMidi.ts`.
public enum DecodedMidiEvent: Equatable, Sendable {
    case noteOn(note: UInt8, velocity: UInt8, channel: Int, hostTimeMs: Double)
    case noteOff(note: UInt8, velocity: UInt8, channel: Int, hostTimeMs: Double)
    case controlChange(controller: UInt8, value: UInt8, channel: Int, hostTimeMs: Double)

    public var payload: [String: Any] {
        switch self {
        case let .noteOn(note, velocity, channel, hostTimeMs):
            return [
                "type": "noteon",
                "note": Int(note),
                "velocity": Int(velocity),
                "channel": channel,
                "hostTimeMs": hostTimeMs,
            ]
        case let .noteOff(note, velocity, channel, hostTimeMs):
            return [
                "type": "noteoff",
                "note": Int(note),
                "velocity": Int(velocity),
                "channel": channel,
                "hostTimeMs": hostTimeMs,
            ]
        case let .controlChange(controller, value, channel, hostTimeMs):
            return [
                "type": "controlchange",
                "controller": Int(controller),
                "value": Int(value),
                "channel": channel,
                "hostTimeMs": hostTimeMs,
            ]
        }
    }
}

/// Converts CoreMIDI host timestamps (mach absolute ticks) to milliseconds.
public enum MidiHostClock {
    public static func milliseconds(fromHostTicks ticks: UInt64, numer: UInt32, denom: UInt32) -> Double {
        guard denom != 0 else { return 0 }
        let nanos = Double(ticks) * Double(numer) / Double(denom)
        return nanos / 1_000_000
    }
}

/// Decodes Universal MIDI Packets (MIDI 1.0 and MIDI 2.0 channel voice) into
/// plain note on/off and control-change events. Pure value logic: no CoreMIDI
/// types, so it runs unchanged on iOS and in macOS unit tests.
public enum MidiUmpDecoder {
    /// CoreMIDI event packets carry at most 64 32-bit words.
    public static let maxPacketWords = 64

    /// Decodes up to `count` words from `words`. `count` is clamped to the
    /// buffer length and `maxPacketWords`; words are never read past either.
    public static func decode(
        words: UnsafeBufferPointer<UInt32>,
        count: Int,
        hostTimeMs: Double
    ) -> [DecodedMidiEvent] {
        let limit = max(0, min(count, words.count, maxPacketWords))
        guard limit > 0 else { return [] }

        var events: [DecodedMidiEvent] = []
        var index = 0
        while index < limit {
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
                guard index + 1 < limit else {
                    index = limit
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
                index = limit
            }
        }
        return events
    }

    /// Array convenience for tests and non-CoreMIDI callers.
    public static func decode(words: [UInt32], hostTimeMs: Double) -> [DecodedMidiEvent] {
        words.withUnsafeBufferPointer { buffer in
            decode(words: buffer, count: buffer.count, hostTimeMs: hostTimeMs)
        }
    }

    private static func appendChannelVoice(
        status: UInt8,
        data1: UInt8,
        data2: UInt8,
        hostTimeMs: Double,
        into events: inout [DecodedMidiEvent]
    ) {
        let kind = status & 0xF0
        let channel = Int(status & 0x0F) + 1
        switch kind {
        case 0x90 where data2 > 0:
            events.append(.noteOn(note: data1, velocity: data2, channel: channel, hostTimeMs: hostTimeMs))
        case 0x80, 0x90:
            // Note Off, plus Note On with velocity 0 shorthand.
            events.append(
                .noteOff(
                    note: data1,
                    velocity: kind == 0x90 ? 0 : data2,
                    channel: channel,
                    hostTimeMs: hostTimeMs
                )
            )
        case 0xB0:
            events.append(
                .controlChange(controller: data1, value: data2, channel: channel, hostTimeMs: hostTimeMs)
            )
        default:
            break
        }
    }
}
