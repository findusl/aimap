# State 041 — Active connection to IMAP_PUSH (online), one negated true or false AI rule

The connected account has the same rule and fixtures as [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md), with **NOT** applied to its true-or-false question.

## TC 041-01 — Sort on a false answer to a negated question

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver two identified unread inbox messages. Return false for one and true for the other.
2. The message with the false answer moves to Work/Receipts and becomes read. The message with the true answer stays unread in the inbox. Verify [State 041 — Active connection to IMAP_PUSH (online), one negated true or false AI rule](state-041-active-connection-to-imap-push-online-one-negated-true-or-false-ai-rule.md).
