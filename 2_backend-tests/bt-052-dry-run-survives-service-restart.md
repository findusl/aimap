# BT 052 — Resume a queued preview after restarting AIMAP

**Requirements** — [UC 170 — Preview sorting on an IMAP connection](../1_features/uc-170-preview-connection-sorting.md).

**Starting state** — Save an active connection and a rule to mark invoices read. Enable dry run and deliver an unread invoice. Its preview is recorded in the connection's action history, and the invoice remains unread in the inbox.

1. Stop the connection. Request another preview and verify acceptance while the connection is stopped.
2. Restart the service with the same database. Verify the connection is stopped with dry run enabled. Its history still shows one preview for the invoice, which remains unread in the inbox. Send the same dry-run setting again and verify it remains enabled.
3. Start the connection. Verify a second preview is recorded for the same invoice with its read flag unchanged.
4. Turn dry run off. Verify the invoice becomes read and the history shows one performed action and both previews.
