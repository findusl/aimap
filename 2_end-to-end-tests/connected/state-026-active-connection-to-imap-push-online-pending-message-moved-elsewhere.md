# State 026 — Active connection to IMAP_PUSH (online), pending message moved elsewhere

The rule and held reply are those of [State 024 — Active connection to IMAP_PUSH (online), AI decision pending](state-024-active-connection-to-imap-push-online-ai-decision-pending.md). Another client has moved the identified message out of the inbox. [IMAP_PUSH](../imap-fixtures.md#imap_push) finds it unread in Personal/Keep.

## TC 026-01 — Keep a message in its new folder when the rule does not match

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#no-rule-matches).

1. Release the held answer as false if the request is still open. Deliver a different unread message and answer true for it.
2. Verify the new message is read in Work/Receipts. The original remains unread in Personal/Keep and is absent from the inbox. Verify [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 026-02 — A matching AI decision leaves mail in the other client’s chosen folder

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

**Proposed outcome** — [Concurrent folder change](../../open-questions.md#another-client-moves-a-message-during-evaluation).

1. Release the held true answer if the request is still open. Deliver a fresh unread message for which the provider also answers true.
2. The fresh message is read in Work/Receipts. The original appears once in Personal/Keep, still unread, and is absent from Work/Receipts and the inbox. Verify [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).
