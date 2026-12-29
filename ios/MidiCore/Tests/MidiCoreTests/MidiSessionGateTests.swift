import Dispatch
import Foundation
import XCTest
@testable import MidiCore

final class MidiSessionGateTests: XCTestCase {
    func testInitiallyInactive() {
        let gate = MidiSessionGate()
        XCTAssertNil(gate.currentToken())
        XCTAssertFalse(gate.isActive(0))
    }

    func testBeginThenEndLifecycle() {
        let gate = MidiSessionGate()
        let token = gate.begin()
        XCTAssertEqual(gate.currentToken(), token)
        XCTAssertTrue(gate.isActive(token))

        gate.end()
        XCTAssertNil(gate.currentToken())
        XCTAssertFalse(gate.isActive(token))
    }

    func testRestartInvalidatesOldTokenWhileNewTokenIsActive() {
        let gate = MidiSessionGate()
        let first = gate.begin()
        gate.end()
        let second = gate.begin()

        XCTAssertGreaterThan(second, first)
        XCTAssertFalse(gate.isActive(first))
        XCTAssertTrue(gate.isActive(second))
    }

    func testRepeatedEndIsSafeAndNextBeginGetsAFreshToken() {
        let gate = MidiSessionGate()
        let first = gate.begin()
        gate.end()
        gate.end()
        XCTAssertNil(gate.currentToken())
        XCTAssertFalse(gate.isActive(first))

        let second = gate.begin()
        XCTAssertGreaterThan(second, first)
        XCTAssertEqual(gate.currentToken(), second)
    }

    func testConcurrentBeginEndAndReadsStayConsistent() {
        let gate = MidiSessionGate()
        let queue = DispatchQueue(label: "midi-session-gate-tests", attributes: .concurrent)
        DispatchQueue.concurrentPerform(iterations: 200) { index in
            switch index % 4 {
            case 0:
                gate.begin()
            case 1:
                gate.end()
            case 2:
                _ = gate.currentToken()
            default:
                if let token = gate.currentToken() {
                    _ = gate.isActive(token)
                }
            }
        }
        queue.sync {}

        let token = gate.begin()
        XCTAssertEqual(gate.currentToken(), token)
        XCTAssertTrue(gate.isActive(token))
        gate.end()
        XCTAssertFalse(gate.isActive(token))
    }

    func testTokensIncreaseAcrossSequentialSessions() {
        let gate = MidiSessionGate()
        var previous: UInt64 = 0
        for _ in 0..<10 {
            let token = gate.begin()
            XCTAssertGreaterThan(token, previous)
            previous = token
            gate.end()
        }
    }
}
