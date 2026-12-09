# UC 160 — View a connection's action history

The user wants to see which actions AIMAP intended to take on their mail and what happened to each one.

## Main flow

1. From the connections overview, the user opens the action history for a saved connection.
2. The service shows the connection's display name and lists each intended action with its outcome, most recent first.

## Business rules

- Show one entry for each action collected from a matching rule on this connection. This applies to [incoming mail](uc-009-sort-incoming-email.md#business-rules), [inbox catch-up](uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox), [a saved rule applied to previously processed mail](uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save), and [dry-run reprocessing](uc-170-preview-connection-sorting.md). A change made by another mail client creates no separate entry.
- Each entry identifies the rule by its title and the message by its subject and sender address when available. Show the intended action, the full destination folder path for a move, when the outcome was determined, and the outcome below.
- Each entry keeps its original details, including the title of a rule later edited or deleted. The history belongs to the saved connection through [connection edits](uc-130-edit-imap-connection.md#business-rules) and can be viewed while the connection is stopped or reconnecting.
- Identify entries from dry-run evaluations. Later previews and applied actions appear as new entries and leave earlier outcomes intact.

| Outcome | What the user sees |
| --- | --- |
| Would perform | Dry run selected the action. No mailbox change was attempted. |
| Performed by AIMAP | AIMAP made the requested change. |
| Already done | AIMAP found the requested state already in place. For example, another client had already marked the message read or moved it to the intended folder. Disappearance from the inbox alone does not establish that the intended move happened. |
| Failed | AIMAP attempted the action and it failed. Show the reason when known, including when the message disappeared during the attempt. |
| Skipped | AIMAP had collected the action but did not attempt it. Explain what prevented it, such as a later rule decision failing or an earlier mailbox action failing. |

When [another client moves the message during evaluation](uc-009-sort-incoming-email.md#another-client-moves-the-email-out-of-the-inbox-during-evaluation), a collected move shows **Already done** if AIMAP can identify the same message in the requested folder. Otherwise it shows **Skipped**, as do other actions prevented by the message leaving the inbox.

A preparatory check that fails before a mailbox action is submitted leaves the action **Skipped**. If a submitted move cannot be confirmed and AIMAP cannot find the message in the requested folder, it shows **Failed** and explains that the move could not be confirmed. If the message is confirmed in that folder and AIMAP cannot tell which client moved it, it shows **Already done**.

While confirming a submitted move, if AIMAP finds a matching message in the requested folder and observes the inbox copy being marked for deletion, keep the move as **Already done**. Explain both observations and ask the user to check both folders. Preserve the uncertainty over who moved the message and whether the inbox copy is still present. Skip any later actions prevented by the deletion flag. An inbox copy that remains and is later unmarked is eligible for sorting as described in [UC 009](uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion).

If sorting is interrupted after an action is collected but before it is attempted, show it as **Skipped** and explain the interruption. Resuming sorting can collect and apply the action in a new evaluation.

## Alternative flows

### The connection has no actions yet

The service indicates that no rule actions have been selected for mail on this connection yet.
