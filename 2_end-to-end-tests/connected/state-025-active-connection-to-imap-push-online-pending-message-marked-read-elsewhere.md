# State 025 — Active connection to IMAP_PUSH (online), pending message marked read elsewhere

The rule and held reply are those of [State 024 — Active connection to IMAP_PUSH (online), AI decision pending](state-024-active-connection-to-imap-push-online-ai-decision-pending.md). Another client has marked the identified message as read. [IMAP_PUSH](../imap-fixtures.md#imap_push) shows it in the inbox with its read flag set.

## TC 025-01 — Keep the other client’s read flag when the rule does not match

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#no-rule-matches).

1. Release the held answer as false. Deliver another unread message and answer true for it.
2. Verify the new message is read in Work/Receipts. The original is still read in the inbox. Verify [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 025-02 — A matching rule moves mail already marked read by another client

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

**Proposed outcome** — [Already-set read flag](../../open-questions.md#another-client-marks-a-message-read-during-evaluation).

1. Release the held true decision for the original message. Let its move and mark-as-read actions succeed at the server.
2. Verify that the original is read in Work/Receipts, appears there exactly once and is absent from the inbox. Verify [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).
