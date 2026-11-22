# State 033 — Manually stopped connection to IMAP_PUSH (online), two earlier messages and new matching mail

The connection and two earlier invoices meet [State 032 — Manually stopped connection to IMAP_PUSH (online), move rule and two earlier unread messages](state-032-manually-stopped-connection-to-imap-push-online-move-rule-and-two-earlier-unread-messages.md). The fixture also finds a third identified unread invoice delivered during the stop. The saved rule matches all three.

## TC 033-01 — Resume and move only the invoice that arrived during the stop

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

1. Start the connection. Verify that the overview shows **Connected** and the third invoice moves to Work/Receipts.
2. Both invoices that were present before the rule was added remain unread in the inbox. The third is unread in Work/Receipts. Verify [State 031 — Active connection to IMAP_PUSH (online), move rule and two earlier unread messages](../connected/state-031-active-connection-to-imap-push-online-move-rule-and-two-earlier-unread-messages.md). [UC 009](../../1_features/uc-009-sort-incoming-email.md#no-rule-matches)
