# State 004 — Inactive connection to IMAP_NO_PUSH (online)

- The connection uses the [IMAP_NO_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_no_push) fixture.
- The connections overview lists exactly one saved connection. Its display name and server address match the values entered. Its status is **Not connected** and its start/stop toggle is off and available for retry.
- The overview identifies the lack of new-mail notifications as the reason the connection could not start. [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#the-connection-cannot-start)

## TC 004-01 — Retry reports missing new-mail notifications and leaves the connection off

**Use case** — [UC 150 — The connection cannot start](../../1_features/uc-150-start-or-stop-imap-connection.md#the-connection-cannot-start).

1. From **Connections**, try to turn on the connection using its toggle.
2. After the attempt, verify the toggle is off and the overview still identifies the missing notifications. The destination is [State 004](state-004-inactive-connection-to-imap-no-push-online.md).

## TC 004-02 — Switching to a server with new-mail notifications starts the connection

**Use case** — [UC 130 — Edit an IMAP connection](../../1_features/uc-130-edit-imap-connection.md).

**Starting condition** — This connection has no saved filtering rules.

1. Open **Edit** for the saved connection. Keep its display name and replace its server settings with those of [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push).
2. Select **Save**. The overview confirms the update. Verify the entry shows the new fixture’s address and **Connected**. The new fixture sees AIMAP watching its inbox without a separate start action. The destination is [State 002 — Active connection to IMAP_PUSH (online), no rules](../connected/state-002-active-connection-to-imap-push-online-no-rules.md).

## TC 004-03 — Delete the connection

**Use case** — [UC 120 — Delete an IMAP connection](../../1_features/uc-120-delete-imap-connection.md).

1. From **Connections**, choose **Delete**. The confirmation dialog identifies the saved display name and server address.
2. Confirm the deletion. The overview confirms it was deleted and reaches [State 001 — No saved connections](../no-connections/state-001-no-saved-connections.md).
