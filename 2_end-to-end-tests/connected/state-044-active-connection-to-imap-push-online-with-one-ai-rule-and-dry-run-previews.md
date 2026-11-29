# State 044 — Active connection to IMAP_PUSH (online), one AI rule and dry-run previews

The connection, rule and fixtures meet [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md). **Dry run** is on. The fixture retains two identified unread inbox messages. The provider answered once per message, no for the first and yes for the second. The second has exactly two **Action history** entries, previews for **Move to Work/Receipts** and **Mark as read**. The first has no action entries.

## TC 044-01 — Reprocess with new AI answers while keeping dry run on

**Use case** — [UC 170 — The user wants another preview](../../1_features/uc-170-preview-connection-sorting.md#the-user-wants-another-preview).

1. Reverse the AI answers for both messages and choose **Reprocess**. Verify the request is acknowledged, **Dry run** stays on, and the provider answers a new question for each message.
2. Reopen **Action history**. The first message now has exactly one preview of the move and one of the read action. The second keeps its original previews. Both still have one unread copy in the inbox.
3. Arrange no for the first message and yes for the second. Without delivering any new mail, turn off **Dry run**. Verify **Reprocess** is now unavailable and the provider answers a third question for each message. Only the second message moves to Work/Receipts and becomes read. The first stays unread in the inbox.
4. Verify both messages retain their earlier **Would perform** entries and only the second gains **Performed by AIMAP** entries, one per action. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 044-02 — Leave previewed mail that another client took out of the inbox

**Use case** — [UC 170 — Sorting is stopped or interrupted](../../1_features/uc-170-preview-connection-sorting.md#sorting-is-stopped-or-interrupted).

**Required next case**: TC 017-01

1. Stop the connection and verify **Not connected**. As another client, move the second message to Personal/Keep. Arrange a yes answer for each message if asked.
2. Turn off **Dry run** and reload the overview. Verify **Dry run** is still off, **Reprocess** is unavailable, and the connection remains **Not connected**. Both messages remain unread in their respective folders.
3. Start the connection. Verify **Connected**. The provider answers a fresh question for the first message only. The first message moves to Work/Receipts and becomes read. The second still has only one unread copy in Personal/Keep and retains its original preview entries. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 044-03 — Resume in dry run without previewing the same messages again

**Use case** — [UC 170](../../1_features/uc-170-preview-connection-sorting.md) · [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

1. Stop the connection while **Dry run** is on. Deliver an identified unread third message with a fresh subject, arrange a yes answer, and verify the message waits unread in the inbox.
2. Start the connection and verify **Connected** with **Dry run** still on. The provider answers once for the third message. Verify two preview entries for the third message in **Action history** and that it stays unread in the inbox. The original two messages still have only their initial AI calls and action histories.
3. Turn off **Dry run** with the original answers still arranged and yes for the third message. Verify the second and third messages are each read in Work/Receipts and the first remains unread in the inbox. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 044-04 — Queue a new preview while stopped after turning dry run off and back on

**Use case** — [UC 170 — Sorting is stopped or interrupted](../../1_features/uc-170-preview-connection-sorting.md#sorting-is-stopped-or-interrupted).

1. Stop the connection and verify **Not connected** with **Dry run** on. Request another preview and verify the acknowledgement. The provider receives no new questions and both messages stay unread in the inbox.
2. Turn off **Dry run**, then turn it back on while the connection remains stopped. Arrange yes for the first message and no for the second. Choose **Reprocess** again and verify the acknowledgement. The provider still has just its original question for each message.
3. Start the connection in dry run. Verify the provider answers one new question per message. The first message gains previews of the move and read actions, and the second keeps its original entries. Both remain unread in the inbox.
4. Turn off **Dry run**. With the same answers arranged, verify the first message becomes read in Work/Receipts and the second stays unread in the inbox. Verify the first has new performed entries in the history and the provider has answered exactly three times for each message in [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).
