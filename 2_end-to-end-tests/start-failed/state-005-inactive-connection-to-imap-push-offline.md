# State 005 — Inactive connection to IMAP_PUSH (offline)

- The saved settings belong to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push). That server is offline.
- The connections overview lists exactly one saved connection. Its display name and server address match the values entered. Its status is **Not connected** and its start/stop toggle is off and available for retry.
- The overview gives the reason the connection could not start when known. [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#the-connection-cannot-start)

## TC 005-01 — Retrying an offline server leaves the connection off

**Use case** — [UC 150 — The connection cannot start](../../1_features/uc-150-start-or-stop-imap-connection.md#the-connection-cannot-start).

1. From **Connections**, try to turn on the connection using its toggle. Leave the server offline.
2. After the attempt, verify that the toggle is off and the connection remains in [State 005](state-005-inactive-connection-to-imap-push-offline.md).

## TC 005-02 — Replacing the offline server starts the connection automatically

**Use case** — [UC 130 — Edit an IMAP connection](../../1_features/uc-130-edit-imap-connection.md).

**Starting condition** — This connection has no saved filtering rules.

1. Leave the original endpoint offline. Open **Edit** and replace its settings with those of an online instance of [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) at a different endpoint. Keep the display name.
2. Select **Save**. The overview confirms the update. Verify the entry shows the new fixture’s address and **Connected**. The new fixture sees AIMAP watching its inbox without a separate start action. The destination is [State 002 — Active connection to IMAP_PUSH (online), no rules](../connected/state-002-active-connection-to-imap-push-online-no-rules.md).

## TC 005-03 — Delete the connection while the server is offline

**Use case** — [UC 120 — Delete an IMAP connection](../../1_features/uc-120-delete-imap-connection.md).

1. From **Connections**, choose **Delete**. The confirmation dialog identifies the saved display name and server address.
2. With the server still offline, confirm the deletion. The overview confirms it was deleted and reaches [State 001 — No saved connections](../no-connections/state-001-no-saved-connections.md).

## TC 005-04 — A failed connection waits for manual start after the server returns

**Use case** — [UC 150 — Start or stop an IMAP connection](../../1_features/uc-150-start-or-stop-imap-connection.md).

**Starting condition** — This connection has no saved filtering rules.

1. Start [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) at the saved address and port with the saved credentials. Before any user action, the toggle stays off and the fixture sees no connection attempt from AIMAP.
2. From **Connections**, turn on the toggle. Verify the entry shows **Connected** and the restored fixture sees AIMAP watching its inbox. The destination is [State 002 — Active connection to IMAP_PUSH (online), no rules](../connected/state-002-active-connection-to-imap-push-online-no-rules.md).
