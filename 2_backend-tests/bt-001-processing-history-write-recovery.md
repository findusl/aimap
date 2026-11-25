# BT 001 — Recover from a processing history write failure

**Requirements** — [Recovery after a history write failure](../4_technical-tweaks/incoming-mail-notifications.md#recovering-from-a-history-write-failure) and [UC 009 — No rule matches](../1_features/uc-009-sort-incoming-email.md#no-rule-matches).

**Starting state** — Run the backend with a fresh SQLite database and one active connection with no filtering rules to an online [IMAP_PUSH](../8_tooling/e2e/fixtures/imap/spec.md#imap_push) fixture. Its inbox is empty.

1. Deliver a uniquely identifiable unread message. Verify that the connection’s persisted processing history contains exactly one processed outcome for it.
2. Set up a temporary storage fault that rejects the history write for a second uniquely identifiable message. Deliver that message unread and confirm that its history write was attempted and rejected. Verify that the first outcome is still the only entry in the connection’s history.
3. Remove the fault while the second message is still in the inbox. Verify that the backend automatically records it as processed, with one outcome per message and the first outcome retained.
4. Deliver a third uniquely identifiable unread message. Verify that there is exactly one processed outcome per delivered message and that the backend is watching the inbox for new arrivals.
