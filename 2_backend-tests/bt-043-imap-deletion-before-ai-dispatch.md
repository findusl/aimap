# BT 043 — An email marked after the body response stays out of the next AI request

**Requirement** — [UC 009 — The email is marked for deletion](../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion).

Start a connected account without any rules and let it process an identified unread inbox message. Arrange for [IMAP_PUSH](../8_tooling/e2e/fixtures/imap/spec.md#imap_push) to mark that message for deletion immediately after composing its first complete body response. The response still carries its original flags. The next flag read can see the deletion.

Save a matching AI rule with **Apply to previously processed mail still in the inbox** selected. This uses the same AI evaluation as a new arrival. Once the replay settles, the target stays unread and marked in the inbox, and the provider received no request for it. Deliver a later unmarked message and verify that the provider receives its question and the matching action succeeds.
