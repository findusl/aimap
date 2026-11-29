# BT 057 — Preview a replacement mailbox while the connection stays active

**Requirements** — [UC 130 — Edit an IMAP connection](../1_features/uc-130-edit-imap-connection.md#business-rules) · [UC 170 — Preview sorting on an IMAP connection](../1_features/uc-170-preview-connection-sorting.md#business-rules).

**Starting state** — Two separate IMAP mailboxes have matching inbox UIDVALIDITY values. An active connection points to the first with dry run on and a rule to mark invoices read.

1. Deliver an unread invoice to the first mailbox and verify its proposed read is recorded. Deliver a different unread invoice with the same UID to the second mailbox.
2. Edit the active connection to point to the second mailbox. Verify it reconnects automatically with dry run on. The second invoice remains unread and receives exactly one proposed action. The first invoice's earlier preview stays in the connection's history.
3. Turn off dry run. Verify the second invoice becomes read and gains an applied action. The first remains unread in its original mailbox and retains only its preview.
