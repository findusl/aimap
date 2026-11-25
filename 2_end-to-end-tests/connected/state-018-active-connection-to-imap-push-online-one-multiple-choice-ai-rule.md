# State 018 — Active connection to IMAP_PUSH (online), one multiple choice AI rule

The connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its only rule, **Read AI receipts**, asks “Which category fits?” with options Receipt and Other. It selects Receipt at a minimum confidence of 80%, marks matches as read and stops after a match. Decisions come from [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider).

## TC 018-01 — The selected AI option matches at or above its confidence threshold

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver four identified unread inbox messages. For each, return the specified choice and confidence.
   - Receipt at 79% → unread.
   - Receipt at 80% → read.
   - Receipt at 81% → read.
   - Other at 95%, Receipt at 5% → unread.
2. Verify each expected flag in the inbox, including the exact-threshold match. The destination is [State 018 — Active connection to IMAP_PUSH (online), one multiple choice AI rule](state-018-active-connection-to-imap-push-online-one-multiple-choice-ai-rule.md).

## TC 018-02 — Change the selected AI option and its minimum confidence

**Use case** — [UC 220](../../1_features/uc-220-edit-filtering-rule.md).

1. Edit **Read AI receipts**. Keep both choices, select Other as the option to check, change the threshold to 40%, and save.
2. Reopen the details and verify the option, confidence and mark-as-read action in [State 042 — Active connection to IMAP_PUSH (online), AI rule checking Other at 40 percent](state-042-active-connection-to-imap-push-online-ai-rule-checking-other-at-40-percent.md).
