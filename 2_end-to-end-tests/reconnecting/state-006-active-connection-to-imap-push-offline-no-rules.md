# State 006 — Active connection to IMAP_PUSH (offline), no rules

- [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) went offline while AIMAP was watching its mailbox. The saved settings still identify that mailbox.
- The overview lists the same single connection, shows that it is reconnecting, and keeps its start/stop toggle on. Its filtering rules view shows **No saved rules**.

## TC 006-01 — Reconnect automatically when the server returns

**Use case** — [UC 150 — An active connection loses contact with its server](../../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server).

1. Confirm that **Connections** shows **Reconnecting** and that the fixture reports the previous mailbox session has ended. Bring the same server back online at its original address and port as soon as both are observed.
2. Without taking any action in AIMAP, verify that the server sees AIMAP watching the inbox on a new session and that the same entry in **Connections** changes to **Connected**. Verify [State 002 — Active connection to IMAP_PUSH (online), no rules](../connected/state-002-active-connection-to-imap-push-online-no-rules.md).

## TC 006-02 — Stop retrying before the server returns

**Use case** — [UC 150 — An active connection loses contact with its server](../../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server).

**Fixture** — [TIME](../../8_tooling/e2e/fixtures/time/spec.md#time) when the runner manages the deployment.

1. While the server is offline and the overview shows **Reconnecting**, turn off the start/stop toggle. The overview shows **Not connected**.
2. Record the IMAP fixture's total count of connection attempts, then bring the same server back online. Observe the full [one-minute retry window](../../1_features/uc-150-start-or-stop-imap-connection.md#timing), advancing reconnect timers if the time fixture is available. Allow any due attempt to reach the server. Verify that the fixture's count stayed the same and the overview reaches [State 003 — Manually stopped connection to IMAP_PUSH (online), no rules](../manually-stopped/state-003-manually-stopped-connection-to-imap-push-online-no-rules.md).

## TC 006-03 — Mail waits in the inbox while AIMAP reconnects

**Use case** — [UC 150 — An active connection loses contact with its server](../../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server).

1. Keep the fixture's IMAP endpoint offline. Through its mailbox controls, place two distinguishable unread messages in the inbox and record their identities.
2. Check that the overview still shows the connection switched on and reconnecting. Verify [State 010 — Active connection to IMAP_PUSH (offline), no rules, two unread messages waiting](state-010-active-connection-to-imap-push-offline-no-rules-two-unread-messages-waiting.md).

## TC 006-04 — A failed automatic attempt leaves the connection reconnecting

**Use case** — [UC 150 — An active connection loses contact with its server](../../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server).

**Fixture** — Keep the original IMAP_PUSH mailbox offline. At that endpoint, temporarily use the [fixture mode that refuses the IMAP greeting](../../8_tooling/e2e/fixtures/imap/spec.md#connection-security) with the same connection security setting.

1. Observe the fixture refuse and close two automatic connection attempts from AIMAP.
2. Refresh **Connections**. Verify that the same connection still shows **Reconnecting** and its toggle is on.
3. Remove the refusal and bring the original mailbox back online at the same endpoint. Verify that AIMAP watches its inbox again and shows **Connected** without a manual start. The destination is [State 002 — Active connection to IMAP_PUSH (online), no rules](../connected/state-002-active-connection-to-imap-push-online-no-rules.md).
