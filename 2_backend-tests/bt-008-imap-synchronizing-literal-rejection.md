# BT 008 — Handle refusal of a synchronizing IMAP literal

**Requirement** — [IMAP command completion](../4_technical-tweaks/backend.md#imap-command-completion).

**Starting state** — [IMAP_SCRIPTED_PEER](../8_tooling/e2e/fixtures/imap/spec.md#imap_scripted_peer) offers `LOGIN`. Use a synthetic ASCII username and a non-ASCII password that the service sends as a synchronizing literal. Each attempt uses a fresh loopback connection.

1. Open a mailbox connection. Verify the `LOGIN` prefix declares the password's octet count and requests continuation. In place of continuation, the peer replies `BAD` with the command's own tag and closes its sending side. Verify the service reports authentication failure and sends no additional bytes.
2. Repeat with a peer that sends a continuation and then accepts the login. Verify it receives the exact password octets and the command terminator, and the service opens the mailbox connection.
3. Repeat the successful exchange after injecting an unrelated tagged `BAD` before the continuation. Verify the same successful result and exact literal bytes.
