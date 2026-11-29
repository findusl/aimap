# State 008 — Active connection to IMAP_PUSH (online), no rules, two unread messages present at activation

- The overview shows the saved connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) switched on and **Connected**. Its **Filtering rules** view shows **No saved rules**.
- Two identified unread messages were in this mailbox before the service began or resumed watching it. The fixture still finds each of them unread in the inbox.

## TC 008-01 — New and earlier messages stay unread without rules

**Use case** — [UC 009 — No rule matches](../../1_features/uc-009-sort-incoming-email.md#no-rule-matches).

1. Deliver a third, distinguishable unread message to the inbox while the connection is active.
2. Inspect the three messages through the fixture. The new message and both earlier messages are still unread in the inbox. The destination is [State 008](state-008-active-connection-to-imap-push-online-no-rules-two-unread-messages-present-at-activation.md).

## TC 008-02 — By default, saving a matching rule leaves earlier invoices in the inbox

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

**Starting condition** — Use two distinguishable earlier messages whose subjects both contain `invoice`.

1. Add **File receipts** with subject contains `invoice`, a move to Work/Receipts, and continue after a match. Verify **Apply to previously processed mail still in the inbox** is unchecked. Leave it unchecked and save.
2. Confirm the saved rule, then deliver a new unread invoice. Wait for it to appear unread in Work/Receipts. Both invoices from before the rule was added are still unread in the inbox and absent from Work/Receipts. Verify [State 031](state-031-active-connection-to-imap-push-online-move-rule-and-two-earlier-unread-messages.md). [UC 009](../../1_features/uc-009-sort-incoming-email.md)

## TC 008-03 — A new rule moves only the earlier invoice still in the inbox at save

**Use case** — [UC 200 — Apply to existing inbox mail on save](../../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save).

**Starting condition** — Both earlier messages have `invoice` in their subjects.

1. Add **File receipts** at position 1 with subject contains `invoice`, a move to Work/Receipts, and continue after a match. Check **Apply to previously processed mail still in the inbox**. Before saving, verify both messages are still unread in the inbox.
2. Through the fixture, move one of the two invoices to Archive. Save the rule.
3. Verify the invoice that was in the inbox at save appears once in Work/Receipts and is absent from the inbox. The archived invoice is still in Archive. Both remain unread. The destination is [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).

## TC 008-04 — A rejected move leaves the rule saved and the other invoice sorted

**Use case** — [UC 200 — Apply to existing inbox mail on save](../../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save).

**Starting condition** — Both earlier messages have `invoice` in their subjects. The IMAP fixture will reject moves for one of them.

1. Add **File receipts** with subject contains `invoice`, a move to Work/Receipts, and continue after a match. Select the option to apply it to previously processed inbox mail and save.
2. Verify the fixture rejected the move for the designated invoice, which stays unread in the inbox. The other invoice is unread in Work/Receipts and absent from the inbox. [UC 009 — An action fails](../../1_features/uc-009-sort-incoming-email.md#an-action-fails)
3. Clear the fixture refusal. Reopen the rule list and verify the new rule is saved in [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).

## TC 008-05 — Another client's changes leave the action history empty

**Use case** — [UC 160 — The connection has no actions yet](../../1_features/uc-160-view-connection-action-history.md#the-connection-has-no-actions-yet).

**Starting condition** — No rule has ever been saved on this connection, as in [TC 001-07](../no-connections/state-001-no-saved-connections.md#tc-001-07--first-start-without-rules-leaves-existing-inbox-mail-unread).

1. Open the saved connection's action history. Verify it shows the connection's display name and explains that no rule actions have been selected.
2. As another mail client, mark one of the two messages read and move it to Work/Receipts. Verify it is read there and the other message is still unread in the inbox.
3. Reopen the history. Verify it still shows the empty notice and zero entries. The connection now meets [State 002](state-002-active-connection-to-imap-push-online-no-rules.md).
