# BT 034 — Reject a NUL inside a SASL PLAIN credential field

**Requirements** — [IMAP SASL PLAIN fields](../4_technical-tweaks/backend.md#imap-sasl-plain-fields).

1. Prepare SASL PLAIN credentials with a NUL inside the username and a normal password. Verify the client reports login failure without constructing an authentication payload. Repeat with a normal username and a NUL inside the password.
2. Prepare a valid UTF-8 username and password. Verify the generated payload contains the empty authorization identity and the two intact fields separated by their required NUL delimiters.
