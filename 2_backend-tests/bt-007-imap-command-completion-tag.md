# BT 007 — Match IMAP completions to the command tag

**Requirement** — [IMAP command completion](../4_technical-tweaks/backend.md#imap-command-completion).

**Starting state** — [IMAP_SCRIPTED_PEER](../8_tooling/e2e/fixtures/imap/spec.md#imap_scripted_peer) accepts a folder lookup. Each transcript uses a fresh endpoint and session. The available folder is `Archive`.

1. Request the account's folders. The peer responds to the folder lookup with an `OK` on an unrelated tag followed by a `NO` on the actual command tag. Verify the lookup reports a folder-listing failure.
2. Repeat with a `NO` on an unrelated tag followed by the `Archive` folder row and an `OK` on the actual command tag. Verify the lookup succeeds and returns `Archive`.
3. Repeat with only each matching completion and its corresponding data. Verify the same failure for `NO` and the same result for `OK`.
