# BT 054 — Preserve staged preview history after changing mailbox targets

**Requirements** — [UC 170 — Preview sorting on an IMAP connection](../1_features/uc-170-preview-connection-sorting.md#business-rules) · [UC 130 — Edit an IMAP connection](../1_features/uc-130-edit-imap-connection.md).

**Starting state** — Two separate [IMAP_PUSH](../8_tooling/e2e/fixtures/imap/spec.md#imap_push) mailboxes have matching inbox UIDVALIDITY values. Connect to the first, save a rule to mark invoices read, and enable dry run.

1. Reject writes to the action history and deliver an identified unread invoice to the first inbox. Verify the preview outcome is staged and the invoice stays unread.
2. Stop the connection. Edit it to use the second mailbox, leaving the write failure in place. Deliver a distinct identified unread invoice to the second inbox with a UID matching the invoice in the first.
3. Remove the write failure and start the edited connection. Verify dry run remains enabled, the first invoice's preview is available in history, and the second invoice receives its own preview and stays unread.
4. Disable dry run. Verify the second invoice becomes read and the first remains unread in its original mailbox. Verify the second gains a performed entry and the first retains only its original preview.
