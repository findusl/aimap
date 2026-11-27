# BT 024 — Repeated identical LIST rows produce one selectable path

**Requirement** — [Backend mailbox names](../4_technical-tweaks/backend.md#filtering-rules).

1. Use a rev1 scripted peer that serves two identical selectable LIST rows for Archive and one selectable row for Receipts.
2. Look up the mailbox paths. Verify that the lookup succeeds and includes Archive and Receipts once each.
