# Incoming mail notifications

For [UC 009 — Sort incoming email](../1_features/uc-009-sort-incoming-email.md#timing), select the standard IMAP mailbox `INBOX`. Use IMAP IDLE on the open connection to receive new-mail notifications. [Mailbox naming](https://www.rfc-editor.org/rfc/rfc9051.html#section-5.1) · [IDLE](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.3.13)

## Recognizing messages after reconnecting

For [resumed sorting](../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox), persist each outcome against the saved connection ID, mailbox, `UIDVALIDITY`, and message `UID`. A UID identifies a message across sessions while the mailbox's UIDVALIDITY stays the same. If that value changes, the server may reuse UID numbers, so an old outcome cannot be matched by UID alone. [IMAP message identifiers](https://www.rfc-editor.org/rfc/rfc9051.html#section-2.3.1.1)

## Recovering from a history write failure

While a saved connection is watching its inbox, a temporary write failure can interrupt recording the outcome for a [message that matches no rules](../1_features/uc-009-sort-incoming-email.md#no-rule-matches). Once storage accepts writes again, automatically record that message as processed if it is still in the inbox. Retain earlier outcomes and continue processing later arrivals.
