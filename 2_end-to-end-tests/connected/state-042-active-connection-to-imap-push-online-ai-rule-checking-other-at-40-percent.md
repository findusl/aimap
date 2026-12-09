# State 042 — Active connection to IMAP_PUSH (online), AI rule checking Other at 40 percent

The connection, question, choices, action and fixtures are those of [State 018 — Active connection to IMAP_PUSH (online), one multiple choice AI rule](state-018-active-connection-to-imap-push-online-one-multiple-choice-ai-rule.md). The saved rule checks Other with a minimum confidence of 40%.

## TC 042-01 — The selected option can match even when another scores higher

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver two unread inbox messages. For the first, give Receipt 60% and Other 40%. For the second, give Receipt 61% and Other 39%.
2. The first becomes read in the inbox. The second stays unread there. Verify [State 042 — Active connection to IMAP_PUSH (online), AI rule checking Other at 40 percent](state-042-active-connection-to-imap-push-online-ai-rule-checking-other-at-40-percent.md).
