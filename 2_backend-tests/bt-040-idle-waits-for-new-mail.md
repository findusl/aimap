# BT 040 — An established IMAP IDLE waits for an inbox change

[Incoming mail notifications](../4_technical-tweaks/incoming-mail-notifications.md) · [IMAP_SCRIPTED_PEER](../8_tooling/e2e/fixtures/imap/spec.md#imap_scripted_peer)

1. Select an empty INBOX on an IMAP4rev1 server advertising IDLE and let the server acknowledge the command. Keep the server silent after the continuation.
2. Check that the notification wait is pending while the peer withholds any update. Send an unsolicited EXISTS for one newly arrived message and verify the same wait completes successfully.

[Executable test](../5_backend/src/imap/idle_notification_tests.rs)
