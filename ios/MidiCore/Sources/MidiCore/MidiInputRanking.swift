import Foundation

/// Pure-Swift ranking of CoreMIDI inputs for automatic selection. Mirrors the
/// TypeScript implementation in `src/midi/devicePreference.ts`; both test
/// suites read `tests/fixtures/midi-input-ranking.json` so the rules cannot
/// drift apart (for example, substrings like "Nordic" must not match "nord").
public enum MidiInputRanking {
    private static let pianoKeywords = try! NSRegularExpression(
        pattern: #"\b(piano|keyboard|keys|usb[-\s]?midi|klavier|clavier)\b"#,
        options: [.caseInsensitive]
    )
    private static let pianoBrands = try! NSRegularExpression(
        pattern: #"\b(yamaha|roland|kawai|casio|korg|nord|clavia|dexibell|kurzweil|alesis|studiologic|numa|donner|gewa|dynatone|medeli|ringway|williams)\b"#,
        options: [.caseInsensitive]
    )
    private static let virtualPorts = try! NSRegularExpression(
        pattern: #"\b(iac\s+driver|iac\s+bus|loopmidi|loopbe|midi\s+through|microsoft\s+gs|wavetable|virtual)\b"#,
        options: [.caseInsensitive]
    )

    public static func preferenceScore(name: String, manufacturer: String) -> Int {
        let text = "\(manufacturer) \(name)"
        if matches(virtualPorts, text) { return -1 }
        if matches(pianoKeywords, text) { return 2 }
        if matches(pianoBrands, text) { return 1 }
        return 0
    }

    private static func matches(_ expression: NSRegularExpression, _ text: String) -> Bool {
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        return expression.firstMatch(in: text, options: [], range: range) != nil
    }
}
