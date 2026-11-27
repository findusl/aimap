# BT 021 — Keep an active connection recovering through a transient state write failure

**Requirements** — [UC 150 — An active connection loses contact with its server](../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server) and [UC 150 — Mail already in the inbox](../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

**Starting state** — Use an active connection to [IMAP_PUSH](../8_tooling/e2e/fixtures/imap/spec.md#imap_push) with a rule to mark invoices read. Deliver an unread invoice and verify the service marks it read.

**Variants** — Temporarily reject the write recording that the connection is reconnecting, or reject its first write recording the inbox catch-up boundary and returning it to connected. In the reconnecting-state variant, close the watch connection and refuse new connections at the [relay](../8_tooling/e2e/fixtures/imap/spec.md#imap_command_relay) while the fault is active. Remove the fault when the backend attempts the write or a new connection attempt is observed. In the catch-up variant, the test storage records the rejected write and allows the next one.

1. Take the server offline and deliver a new unread invoice. Verify that the connection reports `reconnecting` while the server remains offline. In the reconnecting-state variant, this happens after the targeted storage rejection.
2. Bring the server online. In the catch-up variant verify the targeted write was rejected during the recovery. Verify that, without another Start, the connection reports `connected`, watches its inbox and marks the waiting invoice read.
3. Deliver another unread invoice and verify it is marked read.
