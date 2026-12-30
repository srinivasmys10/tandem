import Foundation
import XCTest
@testable import MidiCore

final class MidiInputRankingTests: XCTestCase {
    private struct Vector: Decodable {
        let name: String
        let manufacturer: String
        let expected: Int
    }

    func testSharedRankingVectors() throws {
        let repoRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let file = repoRoot.appendingPathComponent("tests/fixtures/midi-input-ranking.json")
        let vectors = try JSONDecoder().decode([Vector].self, from: Data(contentsOf: file))
        XCTAssertFalse(vectors.isEmpty)
        for vector in vectors {
            let score = MidiInputRanking.preferenceScore(
                name: vector.name,
                manufacturer: vector.manufacturer
            )
            XCTAssertEqual(
                score,
                vector.expected,
                "\(vector.manufacturer) / \(vector.name)"
            )
        }
    }
}
