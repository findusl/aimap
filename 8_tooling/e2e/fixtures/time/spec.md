# Time fixture

## TIME

Each runner-managed AIMAP deployment starts with its own time fixture. The fixture uses a private control pipe. When the deployment ends, its clock settings are discarded.

- A test may set the backend's wall clock to an exact Unix time in milliseconds, read it back, and restore the system clock. This supplies the timestamp source for recorded action outcomes. It can be set ahead or back.
- A test may wait until the fixture is controlling a pending automatic IMAP reconnect and advance reconnect timers by a nonnegative duration. Reconnect waits run at their ordinary speed between advances. Advance returns after every retry now due has finished opening its mailbox session, failed to open one, or been cancelled. Inspect the IMAP fixture for evidence that an attempt reached its endpoint.
- The two controls are independent. Changing wall time leaves reconnect waits alone. Advancing reconnect waits leaves the wall-time setting alone. IMAP and AI request timeouts, the duration used to recognize a healthy session, and storage retry waits use real elapsed time.
- A rejected control command or an unavailable deployment fails the fixture operation. A deployment launched without its fixture uses system wall time and ordinary reconnect waits.
