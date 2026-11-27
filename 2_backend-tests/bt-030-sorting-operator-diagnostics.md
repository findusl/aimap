# BT 030 — Explain a sorting failure to the operator

**Requirements** — [UC 009 — Sorting errors](../1_features/uc-009-sort-incoming-email.md#sorting-errors) and [Sorting diagnostics](../4_technical-tweaks/operational-diagnostics.md).

**Starting state** — AIMAP has an active connection to a mailbox with a rule to mark an invoice read. Collect the backend process's standard error. Use a fresh inbox whose first two invoices get UIDs 1 and 2. Give them a distinguishable subject and separate body markers, and use synthetic mailbox credentials. For the AI variants, require a positive provider decision before the read action.

1. Fail one identified invoice. Run with a rejected IMAP mark-as-read action, the AI provider returning HTTP 422 or 503, the AI reply held until the request deadline, and the provider closing its connection without an HTTP response. Run one more variant with a successful HTTP response containing a malformed answers map. Verify the invoice remains unread and the injecting fixture observed the action or decision request.
2. Deliver a fresh invoice with a matching decision where required. Verify it becomes read and the service leaves the first invoice unread. Verify that the failed invoice has a diagnostic on standard error with its connection ID, message UID and cause. Distinguish the read action, HTTP status, expired deadline, failed request and invalid answer. Verify no failure diagnostic is emitted for the successful invoice and neither invoice's content, the question, mailbox credentials nor raw provider reply appear in the diagnostics.
