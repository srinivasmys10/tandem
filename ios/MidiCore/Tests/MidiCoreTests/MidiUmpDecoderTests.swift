import XCTest
@testable import MidiCore

final class MidiUmpDecoderTests: XCTestCase {
    // MARK: - Helpers

    private func midi1(status: UInt8, data1: UInt8, data2: UInt8) -> UInt32 {
        (UInt32(0x2) << 28) | (UInt32(status) << 16) | (UInt32(data1) << 8) | UInt32(data2)
    }

    private func midi2(status: UInt8, data1: UInt8, value: UInt16) -> [UInt32] {
        [
            (UInt32(0x4) << 28) | (UInt32(status) << 16) | (UInt32(data1) << 8),
            UInt32(value) << 16,
        ]
    }

    // MARK: - MIDI 1.0 channel voice

    func testMidi1NoteOnNoteOffAndControlChange() {
        let words: [UInt32] = [
            midi1(status: 0x90, data1: 60, data2: 80),
            midi1(status: 0x80, data1: 60, data2: 64),
            midi1(status: 0xB0, data1: 64, data2: 127),
        ]
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: words, hostTimeMs: 1000),
            [
                .noteOn(note: 60, velocity: 80, channel: 1, hostTimeMs: 1000),
                .noteOff(note: 60, velocity: 64, channel: 1, hostTimeMs: 1000),
                .controlChange(controller: 64, value: 127, channel: 1, hostTimeMs: 1000),
            ]
        )
    }

    func testMidi1VelocityZeroNoteOnBecomesNoteOff() {
        let words = [midi1(status: 0x90, data1: 64, data2: 0)]
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: words, hostTimeMs: 5),
            [.noteOff(note: 64, velocity: 0, channel: 1, hostTimeMs: 5)]
        )
    }

    func testMidi1ChannelComesFromLowNibblePlusOne() {
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: [midi1(status: 0x9F, data1: 60, data2: 80)], hostTimeMs: 0),
            [.noteOn(note: 60, velocity: 80, channel: 16, hostTimeMs: 0)]
        )
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: [midi1(status: 0xB2, data1: 7, data2: 100)], hostTimeMs: 0),
            [.controlChange(controller: 7, value: 100, channel: 3, hostTimeMs: 0)]
        )
    }

    func testMidi1MasksDataBytesToSevenBits() {
        // High bits set in data bytes are masked, matching the UMP spec.
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: [midi1(status: 0x90, data1: 0xFF, data2: 0x81)], hostTimeMs: 0),
            [.noteOn(note: 127, velocity: 1, channel: 1, hostTimeMs: 0)]
        )
        // Masking can also turn a malformed note-on into a note-off at velocity 0.
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: [midi1(status: 0x90, data1: 60, data2: 0x80)], hostTimeMs: 0),
            [.noteOff(note: 60, velocity: 0, channel: 1, hostTimeMs: 0)]
        )
    }

    func testMidi1UnsupportedStatusIsConsumedAndNextWordDecoded() {
        let words: [UInt32] = [
            midi1(status: 0xE0, data1: 0, data2: 64), // pitch bend: not forwarded
            midi1(status: 0xD0, data1: 50, data2: 0), // channel pressure: not forwarded
            midi1(status: 0x90, data1: 62, data2: 70),
        ]
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: words, hostTimeMs: 0),
            [.noteOn(note: 62, velocity: 70, channel: 1, hostTimeMs: 0)]
        )
    }

    // MARK: - MIDI 2.0 channel voice

    func testMidi2NoteOnVelocityScaling() {
        func velocity(for value: UInt16) -> DecodedMidiEvent? {
            MidiUmpDecoder.decode(words: midi2(status: 0x90, data1: 60, value: value), hostTimeMs: 0).first
        }

        XCTAssertEqual(velocity(for: 0xFFFF), .noteOn(note: 60, velocity: 127, channel: 1, hostTimeMs: 0))
        XCTAssertEqual(velocity(for: 0x8000), .noteOn(note: 60, velocity: 64, channel: 1, hostTimeMs: 0))
        XCTAssertEqual(velocity(for: 512), .noteOn(note: 60, velocity: 1, channel: 1, hostTimeMs: 0))
        // Very soft but real note-on stays audible instead of vanishing.
        XCTAssertEqual(velocity(for: 1), .noteOn(note: 60, velocity: 1, channel: 1, hostTimeMs: 0))
        // Zero velocity is still the Note Off shorthand.
        XCTAssertEqual(velocity(for: 0), .noteOff(note: 60, velocity: 0, channel: 1, hostTimeMs: 0))
    }

    func testMidi2NoteOffAndControlChange() {
        var words = midi2(status: 0x82, data1: 60, value: 0x4000)
        words += midi2(status: 0xB2, data1: 7, value: 0x8000)
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: words, hostTimeMs: 50),
            [
                .noteOff(note: 60, velocity: 32, channel: 3, hostTimeMs: 50),
                .controlChange(controller: 7, value: 64, channel: 3, hostTimeMs: 50),
            ]
        )
    }

    func testMidi2SkipsUnsupportedMessagesWithoutLosingAlignment() {
        // Per-note pitch bend (0x60) is a 2-word message we do not forward; its
        // second word must not be mistaken for the next message's first word.
        let unsupported: [UInt32] = [
            (UInt32(0x4) << 28) | (UInt32(0x60) << 16),
            0xDEAD_BEEF,
        ]
        let words = unsupported + [midi1(status: 0x90, data1: 64, data2: 90)]
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: words, hostTimeMs: 0),
            [.noteOn(note: 64, velocity: 90, channel: 1, hostTimeMs: 0)]
        )
    }

    func testMidi2TruncatedMessageAtEndOfPacketIsDropped() {
        let truncated = Array(midi2(status: 0x90, data1: 60, value: 0x8000).prefix(1))
        XCTAssertEqual(MidiUmpDecoder.decode(words: truncated, hostTimeMs: 0), [])

        let words = [midi1(status: 0x90, data1: 62, data2: 70)] + truncated
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: words, hostTimeMs: 0),
            [.noteOn(note: 62, velocity: 70, channel: 1, hostTimeMs: 0)]
        )
    }

    // MARK: - Packet framing and boundaries

    func testUtilityAndSystemMessagesAreSkipped() {
        let words: [UInt32] = [
            0x0000_0000, // utility, no-op
            0x1000_0000, // system, ignored
            midi1(status: 0x90, data1: 60, data2: 80),
        ]
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: words, hostTimeMs: 0),
            [.noteOn(note: 60, velocity: 80, channel: 1, hostTimeMs: 0)]
        )
    }

    func testSysExAndUnknownTypesStopThePacket() {
        for header: UInt32 in [0x3000_0000, 0x5000_0000, 0x6000_0000, 0xF000_0000] {
            let words = [header, midi1(status: 0x90, data1: 60, data2: 80)]
            XCTAssertEqual(MidiUmpDecoder.decode(words: words, hostTimeMs: 0), [])
        }
    }

    func testEmptyInputsAndZeroCountsReturnNoEvents() {
        XCTAssertEqual(MidiUmpDecoder.decode(words: [], hostTimeMs: 0), [])
        let words = [midi1(status: 0x90, data1: 60, data2: 80)]
        words.withUnsafeBufferPointer { buffer in
            XCTAssertEqual(MidiUmpDecoder.decode(words: buffer, count: 0, hostTimeMs: 0), [])
            XCTAssertEqual(MidiUmpDecoder.decode(words: buffer, count: -5, hostTimeMs: 0), [])
        }
    }

    func testCountLargerThanBufferDoesNotReadPastTheEnd() {
        let words = [
            midi1(status: 0x90, data1: 60, data2: 80),
            midi1(status: 0x90, data1: 62, data2: 70),
        ]
        let decoded = words.withUnsafeBufferPointer { buffer in
            MidiUmpDecoder.decode(words: buffer, count: 500, hostTimeMs: 0)
        }
        XCTAssertEqual(
            decoded,
            [
                .noteOn(note: 60, velocity: 80, channel: 1, hostTimeMs: 0),
                .noteOn(note: 62, velocity: 70, channel: 1, hostTimeMs: 0),
            ]
        )
    }

    func testPacketWordsAreClampedToTheUmpMaximum() {
        let words = Array(
            repeating: midi1(status: 0x90, data1: 60, data2: 80),
            count: MidiUmpDecoder.maxPacketWords + 1
        )
        XCTAssertEqual(MidiUmpDecoder.decode(words: words, hostTimeMs: 0).count, MidiUmpDecoder.maxPacketWords)
        XCTAssertEqual(MidiUmpDecoder.maxPacketWords, 64)
    }

    func testMixedPacketPreservesEventOrder() {
        var words: [UInt32] = []
        words.append(midi1(status: 0x90, data1: 60, data2: 80))
        words += midi2(status: 0x90, data1: 64, value: 0xFFFF)
        words.append(0x1000_0000) // system, ignored
        words.append(midi1(status: 0xB0, data1: 64, data2: 0))
        words.append(midi1(status: 0x90, data1: 60, data2: 0))
        XCTAssertEqual(
            MidiUmpDecoder.decode(words: words, hostTimeMs: 42),
            [
                .noteOn(note: 60, velocity: 80, channel: 1, hostTimeMs: 42),
                .noteOn(note: 64, velocity: 127, channel: 1, hostTimeMs: 42),
                .controlChange(controller: 64, value: 0, channel: 1, hostTimeMs: 42),
                .noteOff(note: 60, velocity: 0, channel: 1, hostTimeMs: 42),
            ]
        )
    }

    // MARK: - JS bridge payload contract

    func testPayloadMatchesCoreMidiNativeEventKeys() {
        let noteOn = DecodedMidiEvent.noteOn(note: 60, velocity: 80, channel: 2, hostTimeMs: 12.5).payload
        XCTAssertEqual(Set(noteOn.keys), ["type", "note", "velocity", "channel", "hostTimeMs"])
        XCTAssertEqual(noteOn["type"] as? String, "noteon")
        XCTAssertEqual(noteOn["note"] as? Int, 60)
        XCTAssertEqual(noteOn["velocity"] as? Int, 80)
        XCTAssertEqual(noteOn["channel"] as? Int, 2)
        XCTAssertEqual(noteOn["hostTimeMs"] as? Double, 12.5)

        let noteOff = DecodedMidiEvent.noteOff(note: 61, velocity: 0, channel: 1, hostTimeMs: 7).payload
        XCTAssertEqual(Set(noteOff.keys), ["type", "note", "velocity", "channel", "hostTimeMs"])
        XCTAssertEqual(noteOff["type"] as? String, "noteoff")
        XCTAssertEqual(noteOff["note"] as? Int, 61)
        XCTAssertEqual(noteOff["velocity"] as? Int, 0)
        XCTAssertEqual(noteOff["channel"] as? Int, 1)
        XCTAssertEqual(noteOff["hostTimeMs"] as? Double, 7)

        let control = DecodedMidiEvent.controlChange(controller: 64, value: 127, channel: 16, hostTimeMs: 3.25).payload
        XCTAssertEqual(Set(control.keys), ["type", "controller", "value", "channel", "hostTimeMs"])
        XCTAssertEqual(control["type"] as? String, "controlchange")
        XCTAssertEqual(control["controller"] as? Int, 64)
        XCTAssertEqual(control["value"] as? Int, 127)
        XCTAssertEqual(control["channel"] as? Int, 16)
        XCTAssertEqual(control["hostTimeMs"] as? Double, 3.25)
    }
}
