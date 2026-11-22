# State 034 — Active connection to IMAP_PUSH (offline), move rule and matching mail waiting

The connection and saved rule meet [State 036 — Active connection to IMAP_PUSH (offline), one text move rule](state-036-active-connection-to-imap-push-offline-one-text-move-rule.md). Two matching messages and a nonmatching message were delivered to the inbox during this outage. All three are identifiable and unread.

## TC 034-01 — Sort waiting mail on automatic reconnection

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server).

1. Restore the same endpoint without touching the connection toggle. The overview returns to **Connected**.
2. Both matching messages appear once each in Work/Receipts and remain unread. The nonmatching message stays unread in the inbox. Verify [State 013 — Active connection to IMAP_PUSH (online), one text move rule](../connected/state-013-active-connection-to-imap-push-online-one-text-move-rule.md). [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox)
