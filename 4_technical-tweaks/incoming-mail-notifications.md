# Incoming mail notifications

For [UC 009 — Sort incoming email](../1_features/uc-009-sort-incoming-email.md#timing), select the standard IMAP mailbox `INBOX`. Use IMAP IDLE on the open connection to receive new-mail notifications. [Mailbox naming](https://www.rfc-editor.org/rfc/rfc9051.html#section-5.1) · [IDLE](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.3.13)

Check notification support before selecting INBOX for the notification session. A rev1 peer must advertise `IDLE` to use that extension. A rev2-only peer can use its base IDLE command. [IMAP4rev1 IDLE extension](https://www.rfc-editor.org/rfc/rfc2177.html#section-3)

## Scheduling automatic reconnects

For [UC 150 — An active connection loses contact with its server](../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server), track the retry sequence per connection. Begin with the first range below after the initial loss of contact. Advance one range each time an automatic attempt fails or a re-established session loses contact before it has been healthy for one continuous minute.

| Wait | Delay in seconds |
| --- | --- |
| First | 1–2 |
| Second | 2–4 |
| Third | 4–8 |
| Fourth | 8–16 |
| Fifth | 16–32 |
| Sixth and later | 30–60 |

Draw a new delay on each wait. After a session has stayed healthy for one continuous minute, use the first range again on the next loss. Measure the delay from detection of the loss or the end of the failed attempt. **Stop** cancels a pending retry. A new explicit **Start** can attempt immediately. A failed initial start leaves the connection inactive.

## Recognizing messages after reconnecting

For [resumed sorting](../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox), persist each outcome against the saved connection ID, mailbox, `UIDVALIDITY`, and message `UID`. A UID identifies a message across sessions while the mailbox's UIDVALIDITY stays the same. If that value changes, the server may reuse UID numbers, so an old outcome cannot be matched by UID alone. [IMAP message identifiers](https://www.rfc-editor.org/rfc/rfc9051.html#section-2.3.1.1)

## Recovering from a history write failure

While a saved connection is watching its inbox, a temporary write failure can interrupt recording the outcome for a [message that matches no rules](../1_features/uc-009-sort-incoming-email.md#no-rule-matches). Once storage accepts writes again, automatically record that message as processed if it is still in the inbox. Retain earlier outcomes and continue processing later arrivals.

If recording history interrupts the watcher, schedule the next session attempt 500 milliseconds after the interrupted attempt ends. An explicit **Stop** can cancel that pause. This storage retry uses a short delay so persisting the same outcome can resume without spinning on a write refusal.
