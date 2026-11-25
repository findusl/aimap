# State 036 — Active connection to IMAP_PUSH (offline), one text move rule

The saved rule and its selected text comparison are those of [State 013 — Active connection to IMAP_PUSH (online), one text move rule](../connected/state-013-active-connection-to-imap-push-online-one-text-move-rule.md). The connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) lost contact while active. Its toggle is on and the overview shows it is reconnecting. The endpoint is offline and the mailbox persists.

## TC 036-01 — Matching and nonmatching mail wait in the inbox during an outage

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

1. With the IMAP endpoint offline, place three distinguishable unread messages in the inbox. Use values for the saved condition so two match and one does not.
2. Verify all three are unread in the fixture's inbox and the connection is still reconnecting. Verify [State 034 — Active connection to IMAP_PUSH (offline), move rule and matching mail waiting](state-034-active-connection-to-imap-push-offline-move-rule-and-matching-mail-waiting.md).
