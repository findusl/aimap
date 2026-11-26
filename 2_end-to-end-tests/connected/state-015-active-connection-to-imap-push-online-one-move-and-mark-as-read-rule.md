# State 015 — Active connection to IMAP_PUSH (online), one move and mark as read rule

The connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its only rule is **File and read invoices**. It matches subject contains `invoice`, moves matches to Work/Receipts, marks them as read and stops after a match.

## TC 015-01 — Move and mark the same message as read

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

**Fixture** — INBOX and Work/Receipts have different IMAP UID validity values in [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push).

1. Deliver an identified unread invoice and a distinguishable unread order to the inbox. Only the invoice subject contains `invoice`.
2. The invoice appears once in Work/Receipts, marked read, and is absent from the inbox. The order stays unread in the inbox. Verify [State 015 — Active connection to IMAP_PUSH (online), one move and mark as read rule](state-015-active-connection-to-imap-push-online-one-move-and-mark-as-read-rule.md).

## TC 015-02 — Change the saved condition and remove one action

**Use case** — [UC 220](../../1_features/uc-220-edit-filtering-rule.md).

1. Edit the rule. Change its title to **File receipts**, replace the text condition with sender address ends with `@work.test`, remove **Mark as read**, keep the move, and enable continue after match. Save.
2. Reopen the list and details. Verify there is one rule with the new title, only the sender condition and move action, and the updated continue setting in [State 013 — Active connection to IMAP_PUSH (online), one text move rule](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).
