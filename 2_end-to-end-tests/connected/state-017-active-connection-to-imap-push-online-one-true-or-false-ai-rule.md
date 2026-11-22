# State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule

The connection to [IMAP_PUSH](../imap-fixtures.md#imap_push) is **Connected**. Its only saved rule, **File AI receipts**, asks “Is this a receipt?” as a true-or-false question, moves matches to Work/Receipts, marks them as read, and stops after a match. [AI_DECIDER](../ai-fixtures.md#ai_decider) controls the decisions.

## TC 017-01 — Only a true AI answer moves the message and marks it read

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver two identified unread inbox messages. Have the provider return true for the first and false for the second.
2. Verify that the first appears once in Work/Receipts and is read, while the second stays unread in the inbox. The move does not start a new sorting decision for the first arrival. Verify [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 017-02 — The message stays unread in the inbox while the AI answer is pending

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Arrange for [AI_DECIDER](../ai-fixtures.md#ai_decider) to hold its reply for one identified message. Deliver that unread message to the inbox.
2. When the provider receives the question, record the elapsed time since delivery and keep its reply on hold. The message is still unread in the inbox. Verify [State 024 — Active connection to IMAP_PUSH (online), AI decision pending](state-024-active-connection-to-imap-push-online-ai-decision-pending.md). [UC 009 timing](../../1_features/uc-009-sort-incoming-email.md#timing)

## TC 017-03 — Negate a saved true-or-false AI condition

**Use case** — [UC 220](../../1_features/uc-220-edit-filtering-rule.md).

1. Edit **File AI receipts**. Negate its receipt question, leaving both actions in place. Save.
2. Reopen the details. Verify the negation applies to that question and the move and read actions are still present. Verify [State 041 — Active connection to IMAP_PUSH (online), one negated true or false AI rule](state-041-active-connection-to-imap-push-online-one-negated-true-or-false-ai-rule.md).
