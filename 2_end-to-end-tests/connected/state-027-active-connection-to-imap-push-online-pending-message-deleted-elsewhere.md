# State 027 — Active connection to IMAP_PUSH (online), pending message deleted elsewhere

The rule and held reply are those of [State 024 — Active connection to IMAP_PUSH (online), AI decision pending](state-024-active-connection-to-imap-push-online-ai-decision-pending.md). Another client deleted the identified message. [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) no longer finds it in the mailbox.

## TC 027-01 — Deleted mail stays gone and the next message is sorted

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#the-email-was-deleted-during-sorting).

1. Release the held true answer at the provider if the request is still open. Deliver a different identified unread message and answer true for it.
2. Verify that the new message is read in Work/Receipts. The deleted message is absent from every folder. Verify [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).
