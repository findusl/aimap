# State 041 — Active connection to IMAP_PUSH (online), one negated true or false AI rule

The active connection has the same rule and fixtures as [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md), with **NOT** applied to its true-or-false question.

## TC 041-01 — A negated question matches below the yes confidence minimum

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver four identified unread inbox messages. Give the first three yes confidences of 79%, 80% and 81%, and answer no with certainty for the fourth.
2. The 79% and certain-no messages move to Work/Receipts and become read. The other two stay unread in the inbox. Verify [State 041 — Active connection to IMAP_PUSH (online), one negated true or false AI rule](state-041-active-connection-to-imap-push-online-one-negated-true-or-false-ai-rule.md).
