# UC 170 — Preview sorting on an IMAP connection

The user wants to tune rules using their real inbox before letting AIMAP apply them.

## Main flow

1. The user turns on **Dry run** for a saved connection. The service confirms the current setting.
2. As the connection [sorts mail](uc-009-sort-incoming-email.md), AIMAP evaluates the rules and records its intended actions in the connection's [action history](uc-160-view-connection-action-history.md). The mail stays as it was on the server.
3. The user turns off **Dry run**. The service confirms the setting and reprocesses the messages previewed during that dry run that are still in the inbox. It applies the actions selected by the new evaluation.

## Business rules

- The setting belongs to one saved connection and starts off. It persists through connection edits, stops, and service restarts.
- While dry run is on, all sorting on that connection previews its actions, including [inbox catch-up](uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox) and [an opted-in rule save](uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save). Enabling it preserves ordinary processing history and leaves already processed or failed mail subject to the existing eligibility rules.
- Reprocessing evaluates each eligible inbox message once per pass, even if it has been previewed more than once. Include messages evaluated by an opted-in rule save and messages whose dry-run evaluation found no match or failed. Follow the [usual rules for mail that leaves the inbox or is marked for deletion](uc-009-sort-incoming-email.md#alternative-flows).
- Pending reprocessing belongs to the saved mailbox target that supplied the previewed messages. Changing the server address, port, connection security, or login name starts a new set of previewed messages. The connection keeps its dry-run setting and recorded action history.
- Reevaluate each message against the full set of rules saved at evaluation time, in their saved order, using fresh AI decisions. When a pass applies actions, [record the result as ordinary sorting](uc-009-sort-incoming-email.md#business-rules).
- Once AIMAP confirms dry run is on, it issues no sorting changes to the mailbox while that setting remains on. Turning dry run off requires a fresh evaluation even for a message whose preview is still in progress.

## Alternative flows

### The user wants another preview

While **Dry run** is on, the user chooses **Reprocess**. The service acknowledges the request and runs another preview pass over messages evaluated during this dry run that are still in the inbox. **Dry run** stays on. If the user turns it off before the requested preview finishes, proceed with fresh evaluation for enforcement.

### Turning off dry run while a saved rule preview is pending

If an [opted-in rule save](uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save) still has pending preview evaluations, include its eligible inbox messages in the fresh evaluation of all rules.

### Sorting is stopped or interrupted

The user can change the saved setting or request another preview. Reprocessing waits until the connection can sort and resumes with sorting after an interruption. If the user turns dry run back on while messages are still waiting to be processed with it off, those messages are eligible for reprocessing in the new dry run. [Start, stop, and reconnect](uc-150-start-or-stop-imap-connection.md) still govern mailbox access.

### The service cannot save the request

The service explains that the setting change or reprocessing request failed. The last confirmed setting still applies, and the user can retry.
