import Foundation

/// Thread-safe start/stop session identity for the native MIDI plugin.
/// Every start and stop bumps the token so delayed main-queue deliveries from
/// an older session are discarded. Safe to read from CoreMIDI's read thread.
public final class MidiSessionGate {
    private let lock = NSLock()
    private var token: UInt64 = 0
    private var accepting = false

    public init() {}

    /// Marks a new session as accepting events and returns its token.
    @discardableResult
    public func begin() -> UInt64 {
        lock.lock()
        defer { lock.unlock() }
        token &+= 1
        accepting = true
        return token
    }

    /// Stops accepting events and invalidates the current token.
    public func end() {
        lock.lock()
        defer { lock.unlock() }
        token &+= 1
        accepting = false
    }

    /// The active session token, or nil when no session is accepting events.
    public func currentToken() -> UInt64? {
        lock.lock()
        defer { lock.unlock() }
        return accepting ? token : nil
    }

    /// True only while `token` is still the active, accepting session.
    public func isActive(_ token: UInt64) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return accepting && self.token == token
    }
}
