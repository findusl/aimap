# Sorting diagnostics

For [UC 009 — Sorting errors](../1_features/uc-009-sort-incoming-email.md#sorting-errors), report each failed message to the operator's standard error stream. Identify the saved connection, the IMAP message UID and the reason when known. An IMAP action refusal identifies the failed action. An AI provider refusal includes its HTTP status. Distinguish a decision deadline expiring from other request trouble and from an unusable provider reply.

Keep credentials, email content, rule questions and raw provider bodies out of sorting diagnostics. Wording can change while preserving the reason and identifiers.
