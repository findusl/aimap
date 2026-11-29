# State 014 — Active connection to IMAP_PUSH (online), one mark as read rule

The connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its only rule, **Read invoices**, matches subject contains `invoice`, marks matching mail as read, and stops after a match.

## TC 014-01 — Mark a matching message as read in place

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver an unread inbox message with a fresh subject containing “your invoice” and one with subject “your order”.
2. The first becomes read in the inbox. The second stays unread there. Keep the first message as the identified invoice in [State 037 — Active connection to IMAP_PUSH (online), invoice marked read by rule](state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md).

## TC 014-02 — Edit a saved rule and add a move action

**Use case** — [UC 220](../../1_features/uc-220-edit-filtering-rule.md).

1. Open **Edit rule** and verify the saved settings. Rename it **File and read invoices** and add a move to Work/Receipts, keeping the read action.
2. Save. The list confirms the update and displays a single renamed rule. Reopen its details and verify [State 015 — Active connection to IMAP_PUSH (online), one move and mark as read rule](state-015-active-connection-to-imap-push-online-one-move-and-mark-as-read-rule.md).

## TC 014-03 — An invalid rule edit blocks saving until corrected

**Use case** — [UC 220](../../1_features/uc-220-edit-filtering-rule.md#the-edited-rule-is-incomplete-or-invalid).

**Input variants** — Remove the only condition, remove the only action, clear the title, or change the condition to an invalid regex.

1. Make the selected edit. Check that the editor identifies the invalid part and prevents saving.
2. Restore the original valid value and save. The overview of rules shows one entry with the original settings in [State 014 — Active connection to IMAP_PUSH (online), one mark as read rule](state-014-active-connection-to-imap-push-online-one-mark-as-read-rule.md).

## TC 014-04 — Browser Back preserves the original rule

**Use case** — [UC 220](../../1_features/uc-220-edit-filtering-rule.md).

1. Edit **Read invoices**. Change its title and replace `invoice` with `order`, then use browser Back without saving.
2. Open the rule details again. Verify the saved title, original subject condition and read action in [State 014 — Active connection to IMAP_PUSH (online), one mark as read rule](state-014-active-connection-to-imap-push-online-one-mark-as-read-rule.md).

## TC 014-05 — Add a second connection with its own rule for the same inbox

**Use case** — [UC 100](../../1_features/uc-100-add-imap-server.md).

1. Save another connection with a distinct display name and the same server and login. Verify both show **Connected**.
2. On the new connection, save **File invoices** with subject contains `invoice`, a move to Work/Receipts, and stop after a match. [UC 200](../../1_features/uc-200-create-filtering-rule.md)
3. Open each connection's rule list. Verify the original has only **Read invoices** and the new one has only **File invoices**, reaching [State 043](../multiple-connections/state-043-two-active-connections-to-imap-push-online-shared-inbox.md).
