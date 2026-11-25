# State 009 — Manually stopped connection to IMAP_PUSH (online), no rules, two unread messages waiting

- The overview shows one connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push), with its toggle off and status **Not connected**. Its **Filtering rules** view shows **No saved rules**.
- Two identified messages arrived in the inbox after the user stopped the connection. Both are unread and the fixture has no AIMAP session watching the mailbox.

## TC 009-01 — Resuming without rules leaves waiting mail unread in the inbox

**Use case** — [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

1. Turn on the connection in the overview. Verify that the fixture sees AIMAP reconnect and the saved entry shows **Connected**.
2. Check the two waiting messages through the fixture. They remain unread in the inbox, reaching [State 008 — Active connection to IMAP_PUSH (online), no rules, two unread messages present at activation](../connected/state-008-active-connection-to-imap-push-online-no-rules-two-unread-messages-present-at-activation.md). [UC 009](../../1_features/uc-009-sort-incoming-email.md#no-rule-matches)
