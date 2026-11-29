# State 025 — Active connection to IMAP_PUSH (online), pending message marked read elsewhere

The rule and held reply are those of [State 024 — Active connection to IMAP_PUSH (online), AI decision pending](state-024-active-connection-to-imap-push-online-ai-decision-pending.md). Another client has marked the identified message as read. [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) shows it in the inbox with its read flag set.

## TC 025-01 — Keep the other client’s read flag when the rule does not match

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#no-rule-matches).

1. Release the held answer as false. Deliver another unread message and answer true for it.
2. Verify the new message is read in Work/Receipts. The original is still read in the inbox. Open the connection's history. The original has no entries. The new message has two entries under **File AI receipts**, the move and **Mark as read**, both performed by AIMAP. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md). [UC 160](../../1_features/uc-160-view-connection-action-history.md#business-rules)

## TC 025-02 — A matching rule moves mail already marked read by another client

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Release the held true decision for the original message. Verify the fixture finds it read in Work/Receipts, present once and absent from the inbox.
2. Open the connection's history. Verify exactly two entries for that message under **File AI receipts**. The move to Work/Receipts shows **Performed by AIMAP**. **Mark as read** shows **Already done**, reflecting the read flag the other client had already set. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md). [UC 160](../../1_features/uc-160-view-connection-action-history.md#business-rules)
