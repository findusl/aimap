# State 016 — Active connection to IMAP_PUSH (online), one grouped text rule

The connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its only rule, **Read shop mail**, marks mail as read and stops after a match. Its saved condition is sender address ends with `@shop.test` **AND** (subject contains `invoice` **OR NOT** sender name starts with `Robot`).

## TC 016-01 — Only mail matching the grouped AND, OR and NOT conditions is marked read

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver the following identified unread inbox messages. Use `Person` and `Robot Billing` as the two sender names.
   - Shop address, invoice subject, Robot Billing → read.
   - Shop address, order subject, Person → read.
   - Shop address, order subject, Robot Billing → unread.
   - Other address, invoice subject, Person → unread.
2. Inspect the four messages in the inbox for the indicated flags. Verify [State 016 — Active connection to IMAP_PUSH (online), one grouped text rule](state-016-active-connection-to-imap-push-online-one-grouped-text-rule.md).
