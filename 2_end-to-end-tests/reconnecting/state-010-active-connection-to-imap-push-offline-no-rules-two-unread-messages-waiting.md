# State 010 — Active connection to IMAP_PUSH (offline), no rules, two unread messages waiting

- The overview shows one connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) switched on and reconnecting after an outage. Its **Filtering rules** view shows **No saved rules**.
- Two identified unread messages arrived in the fixture inbox during the outage. The IMAP endpoint is still offline.

## TC 010-01 — Automatic reconnection without rules leaves waiting mail unread

**Use case** — [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

1. Bring the fixture's IMAP endpoint back online for the same mailbox. Without any action in AIMAP, the fixture sees AIMAP reconnect and the overview changes to **Connected**.
2. Inspect the two messages placed in the inbox during the outage. Both remain unread in the inbox, reaching [State 008 — Active connection to IMAP_PUSH (online), no rules, two unread messages present at activation](../connected/state-008-active-connection-to-imap-push-online-no-rules-two-unread-messages-present-at-activation.md). [UC 009](../../1_features/uc-009-sort-incoming-email.md#no-rule-matches)
