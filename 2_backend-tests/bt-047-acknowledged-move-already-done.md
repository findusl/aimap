# BT 047 — A confirmed destination completes the sole move action

**Requirements** — [UC 009 — Record completed sorting](../1_features/uc-009-sort-incoming-email.md#business-rules) · [UC 160 — Action outcomes](../1_features/uc-160-view-connection-action-history.md#business-rules).

1. Start a connection with a subject rule whose only action moves invoices to Archive. Arrange for another client to move an identified invoice there as the fixture receives AIMAP's move command. [IMAP_PUSH](../8_tooling/e2e/fixtures/imap/spec.md#imap_push)
2. Deliver the invoice and wait for its recorded move. Verify it is unread in Archive, its history shows **Already done**, and AIMAP records the message as processed without reporting a sorting failure.
