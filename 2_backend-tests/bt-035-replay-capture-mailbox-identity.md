# BT 035 — Bind a captured rule replay to its mailbox target

**Requirements** — [Mailbox identity of an opted-in rule capture](../4_technical-tweaks/backend.md#mailbox-identity-of-an-opted-in-rule-capture).

**Starting state** — An active connection has processed an invoice. An opted-in rule save has captured that processed UID in the inbox.

1. Replace the saved connection's mailbox target before submitting the captured set. In the replacement inbox, establish a processed invoice with the same UID and UIDVALIDITY.
2. Submit the capture from the old mailbox. Verify it does not create a rule or pending replay on the replacement mailbox.
3. Submit a fresh capture made from the replacement mailbox. Verify the rule saves and the pending replay contains the invoice that the replacement capture identified.
