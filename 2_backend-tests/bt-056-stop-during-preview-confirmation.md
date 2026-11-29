# BT 056 — Stop during a preview's destination check

**Requirements** — [UC 150 — Start or stop an IMAP connection](../1_features/uc-150-start-or-stop-imap-connection.md) · [UC 160 — View a connection's action history](../1_features/uc-160-view-connection-action-history.md#business-rules) · [UC 170 — Preview sorting on an IMAP connection](../1_features/uc-170-preview-connection-sorting.md).

**Starting state** — Dry run is on for a live connection. Its first rule proposes moving invoices to Archive and continues to a second rule that uses an AI answer to decide whether to mark the invoice read.

1. Deliver an unread invoice and hold the AI answer. Move the invoice to Archive as another mail client.
2. Release the AI answer and hold the command session's reply when AIMAP checks Archive. Request Stop. Verify AIMAP disconnects and reports **Not connected** while that reply is held.
3. Release the hold. Verify the suggested move is **Skipped** in action history, with the Stop explanation and the dry-run indicator. There is no read action in history. The invoice's sole copy stays unread in Archive.
