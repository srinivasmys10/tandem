import XCTest
@testable import MidiCore

final class MidiHostClockTests: XCTestCase {
    func testMillisecondsWithUnitTimebase() {
        XCTAssertEqual(
            MidiHostClock.milliseconds(fromHostTicks: 1_000_000, numer: 1, denom: 1),
            1.0,
            accuracy: 1e-9
        )
        XCTAssertEqual(
            MidiHostClock.milliseconds(fromHostTicks: 0, numer: 1, denom: 1),
            0.0
        )
    }

    func testMillisecondsWithAppleSiliconTimebase() {
        // 24 MHz ticks scaled by 125/3 give 1e9 ns = 1000 ms.
        XCTAssertEqual(
            MidiHostClock.milliseconds(fromHostTicks: 24_000_000, numer: 125, denom: 3),
            1000.0,
            accuracy: 1e-9
        )
    }

    func testLargeTickValuesDoNotOverflow() {
        XCTAssertEqual(
            MidiHostClock.milliseconds(fromHostTicks: 1_000_000_000_000, numer: 1, denom: 1),
            1_000_000.0,
            accuracy: 1e-6
        )
    }

    func testInvalidTimebaseReturnsZeroInsteadOfInfinity() {
        XCTAssertEqual(MidiHostClock.milliseconds(fromHostTicks: 1_000_000, numer: 1, denom: 0), 0)
    }
}
