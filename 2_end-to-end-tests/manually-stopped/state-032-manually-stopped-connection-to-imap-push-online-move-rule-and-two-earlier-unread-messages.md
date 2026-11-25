# State 032 — Manually stopped connection to IMAP_PUSH (online), move rule and two earlier unread messages

The connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is manually stopped. The rule and two earlier invoices from [State 031 — Active connection to IMAP_PUSH (online), move rule and two earlier unread messages](../connected/state-031-active-connection-to-imap-push-online-move-rule-and-two-earlier-unread-messages.md) remain in place.

## TC 032-01 — A matching invoice stays in the inbox during a manual stop

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

1. Deliver a third identified unread invoice to this inbox.
2. Find all three messages unread in the inbox while the connection is stopped. Verify [State 033 — Manually stopped connection to IMAP_PUSH (online), two earlier messages and new matching mail](state-033-manually-stopped-connection-to-imap-push-online-two-earlier-messages-and-new-matching-mail.md).
