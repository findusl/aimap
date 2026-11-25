# State 011 — Two active connections to IMAP_PUSH (online), no rules

- The overview lists two connections with distinct display names and server addresses. Each row pairs the correct name and address, shows **Connected**, and has its toggle on. Each connection’s **Filtering rules** view shows **No saved rules**.
- The addresses belong to separate online instances of [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push). Each fixture sees AIMAP watching its own mailbox.

## TC 011-01 — Stopping one connection leaves the other active

**Use case** — [UC 150 — Start or stop an IMAP connection](../../1_features/uc-150-start-or-stop-imap-connection.md).

1. Choose a connection by its display name and address. Turn off only that connection. Its fixture sees AIMAP disconnect.
2. Check both entries and both mailbox sessions. The chosen connection is stopped and the other continues watching its mailbox. The destination is [State 012 — One active and one manually stopped connection to IMAP_PUSH (online), no rules](state-012-one-active-and-one-manually-stopped-connection-to-imap-push-online-no-rules.md). [UC 110](../../1_features/uc-110-view-imap-connections.md)

## TC 011-02 — Canceling deletion keeps both connections active

**Use case** — [UC 120 — The user cancels](../../1_features/uc-120-delete-imap-connection.md#the-user-cancels).

1. Choose **Delete** on one row. Verify that the confirmation dialog identifies the chosen display name and address.
2. Cancel the deletion. Both saved entries are present and both fixtures still have their AIMAP sessions. The destination is [State 011](state-011-two-active-connections-to-imap-push-online-no-rules.md).

## TC 011-03 — Delete one connection and preserve both mailboxes

**Use case** — [UC 120 — Delete an IMAP connection](../../1_features/uc-120-delete-imap-connection.md#business-rules).

**Starting condition** — Each fixture has an identified unread inbox message and an identified read message in another folder. Record their folders and flags.

1. Choose **Delete** on one row. Verify the confirmation identifies that connection, then confirm. The overview reports the deletion.
2. The deleted connection’s fixture sees AIMAP disconnect. Verify through both fixtures that the identified messages retain their original folders and read flags.
3. The other fixture still has AIMAP watching its mailbox. Verify that only its entry remains in [State 002 — Active connection to IMAP_PUSH (online), no rules](../connected/state-002-active-connection-to-imap-push-online-no-rules.md).

## TC 011-04 — Save a rule for only one of two connections

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

**Fixtures** — Provide Work/Receipts in both mailboxes and Work/OnlyHere in the second mailbox alone.

1. Open the first connection's rules. Add **File receipts**, matching subject contains `invoice`. Type “Work/” for the move destination. Work/Receipts is offered and the other mailbox's Work/OnlyHere is absent. Choose Work/Receipts, continue after a match, and save.
2. Open the rule list for each named connection. Verify [State 035 — Two active connections to IMAP_PUSH (online), only one with a move rule](state-035-two-active-connections-to-imap-push-online-only-one-with-a-move-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)
