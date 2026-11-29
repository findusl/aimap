# State 024 — Active connection to IMAP_PUSH (online), AI decision pending

The connected account and its saved rule meet [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md). [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) has received the receipt question for one identified unread inbox message on [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) and is holding the reply. The fixture can distinguish that message from later deliveries.

## TC 024-01 — Mark the message as read from another mail client

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. While the provider holds the decision, use the mail fixture as another client to set its read flag in the inbox.
2. Inspect the identified message through the fixture and verify it is read in the inbox. Keep the answer on hold for [State 025 — Active connection to IMAP_PUSH (online), pending message marked read elsewhere](state-025-active-connection-to-imap-push-online-pending-message-marked-read-elsewhere.md).

## TC 024-02 — Move the message from another mail client

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. While the provider holds the decision, use the mail fixture as another client to move it unread from the inbox to Personal/Keep.
2. Inspect the identified message through the fixture and verify it is unread in Personal/Keep and absent from the inbox. Keep the answer on hold for [State 026 — Active connection to IMAP_PUSH (online), pending message moved elsewhere](state-026-active-connection-to-imap-push-online-pending-message-moved-elsewhere.md).

## TC 024-03 — Delete the message from another mail client

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#the-email-was-deleted-during-sorting).

1. While the provider holds the decision, use the mail fixture as another client to delete it from the mailbox.
2. Inspect the identified message through the fixture and verify it is absent from the mailbox. Keep the answer on hold for [State 027 — Active connection to IMAP_PUSH (online), pending message deleted elsewhere](state-027-active-connection-to-imap-push-online-pending-message-deleted-elsewhere.md).

## TC 024-04 — Applying a rule on save skips mail still awaiting its first decision

**Use case** — [UC 220 — Edit a filtering rule](../../1_features/uc-220-edit-filtering-rule.md#business-rules).

1. Keep the original reply on hold. Arrange for any further receipt question about that message to return true. Open **Edit rule** for **File AI receipts**, select the option to apply it to previously processed inbox mail, and save.
2. Release the original reply as false. Deliver a fresh unread message for which the provider answers true.
3. Verify the fresh message is read in Work/Receipts. The earlier one remains unread in the inbox, and the provider received only its original question for it. The destination is [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 024-05 — A deletion flag lets the next receipt proceed while the original answer is held

**Use case** — [UC 009 — The email is marked for deletion](../../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion).

1. While the provider holds the original answer, mark the pending message for deletion in the inbox. Verify that its only copy is unread and has the reversible deletion flag.
2. Deliver a later unread receipt and arrange a yes answer for it. With the original reply still withheld, verify that the later receipt is read in Work/Receipts. The first stays unread and marked in the inbox, and the provider received only its original question. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).
