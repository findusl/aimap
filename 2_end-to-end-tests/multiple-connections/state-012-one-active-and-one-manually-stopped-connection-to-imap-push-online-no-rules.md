# State 012 — One active and one manually stopped connection to IMAP_PUSH (online), no rules

- Both saved connections are listed with their respective display names and addresses. The entry the user stopped is switched off and shows **Not connected**. The other is switched on and shows **Connected**. Each connection's **Filtering rules** view shows **No saved rules**.
- Each address belongs to a separate online instance of [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push). Only the active connection's fixture has AIMAP watching its mailbox.

## TC 012-01 — Restart one mailbox while the other stays active

**Use case** — [UC 150 — Start or stop an IMAP connection](../../1_features/uc-150-start-or-stop-imap-connection.md).

1. Turn on the stopped connection. Its fixture sees AIMAP connect to its mailbox. The other fixture still sees AIMAP watching its mailbox.
2. Verify that the overview again shows the two corresponding entries in [State 011 — Two active connections to IMAP_PUSH (online), no rules](state-011-two-active-connections-to-imap-push-online-no-rules.md).
