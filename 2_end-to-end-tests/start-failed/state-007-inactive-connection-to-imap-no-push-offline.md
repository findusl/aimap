# State 007 — Inactive connection to IMAP_NO_PUSH (offline)

- The saved settings belong to [IMAP_NO_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_no_push). That server is offline.
- The connections overview lists exactly one connection with the saved display name and server address. After the failed start, it shows **Not connected**, the reason when known, and an off toggle available for retry. [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#the-connection-cannot-start)

## TC 007-01 — Retry after the server returns reports missing new-mail notifications

**Use case** — [UC 150 — The connection cannot start](../../1_features/uc-150-start-or-stop-imap-connection.md#the-connection-cannot-start).

1. Bring the fixture online at the saved address and port. The connection stays off and the server sees no automatic start attempt.
2. Open **Edit** and select **Test connection** with the saved settings unchanged. The editor reports the [new-mail notification error from UC 140](../../1_features/uc-140-test-imap-connection.md#the-test-fails).
3. Return to **Connections** and try to turn on the connection. The toggle stays off and the overview now identifies missing notifications as the reason. The destination is [State 004 — Inactive connection to IMAP_NO_PUSH (online)](state-004-inactive-connection-to-imap-no-push-online.md).
