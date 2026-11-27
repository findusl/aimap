# BT 002 — Schedule automatic IMAP reconnects

**Requirements** — [UC 150 — Timing](../1_features/uc-150-start-or-stop-imap-connection.md#timing) and [Scheduling automatic reconnects](../4_technical-tweaks/incoming-mail-notifications.md#scheduling-automatic-reconnects).

**Starting state** — The backend is starting a saved connection. Use controlled time and random draws, and observe the start and end of each attempt.

1. Complete the first start, then interrupt the session. Fail successive automatic attempts, allowing some to take time. Verify that the service waits 1–2 seconds from detection of the interruption, then 2–4, 4–8, 8–16, 16–32, and 30–60 seconds from the end of the preceding failed attempt. Verify that further delays stay in the 30–60 second range and that different random draws vary the delays.
2. Reconnect and interrupt the session twice, each time before it has been healthy for one minute. Verify that each next delay advances the existing sequence, even if the two sessions together lasted a minute. Reconnect again and keep that session healthy for one continuous minute. Interrupt it and verify that the first range applies again.
3. Stop the connection while a retry is pending. Advance past its planned start and verify that it never starts. Explicitly start the connection again and verify that its attempt begins immediately. Fail that attempt and advance time again. Verify that there is no automatic retry.
4. Interrupt an active session when storing a processing outcome fails. Verify that the next attempt starts 500 milliseconds after the interrupted attempt ends, using the [history recovery delay](../4_technical-tweaks/incoming-mail-notifications.md#recovering-from-a-history-write-failure). On another history-write failure, stop during this pause and verify that the scheduled retry is cancelled.
