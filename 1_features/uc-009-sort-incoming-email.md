# UC 009 — Sort incoming email

The user wants new mail handled according to their rules even when their mail client is closed.

## Main flow

1. The service checks the connection's rules for an email in its inbox.
2. It applies the matching actions on the mail server.

## Business rules

Check the connection's [rules](uc-200-create-filtering-rule.md#business-rules) in order. Skip nonmatching rules. On a match, collect its actions and follow its stop-or-continue setting.

Apply the collected actions in rule order. If several matching rules move the email, the last move reached determines its final folder. A move made while sorting counts as part of the original arrival.

Marking an email as read succeeds if another client has already marked it read.

Each saved connection keeps its own processing history, including failed emails. Record an email as processed once all applicable actions succeed.

The connection's [action history](uc-160-view-connection-action-history.md) shows the outcome of each action collected from its matching rules.

When [dry run](uc-170-preview-connection-sorting.md#business-rules) is on, collect actions for preview and record evaluation separately from ordinary processing. Treat that evaluation as a processing outcome when deciding whether to sort the message again automatically during the same dry run.

## Timing

Sorting starts immediately when a new email arrives in the inbox.

## Alternative flows

### No rule matches

Record the email as processed.

### The email is marked for deletion

When the service observes the IMAP `\Deleted` flag, it skips the email and continues with other arrivals. While the flag is set, it sends no further questions about the email to the AI provider and takes no further rule actions. If the service observes the flag while waiting for an AI answer, it continues sorting other arrivals without waiting for that answer.

If another mail client clears the flag while the email is still in the inbox, an active connection automatically sorts it if that connection has no processing outcome for it. A connection keeps any outcome it recorded before the flag was set.

### The email was deleted during sorting

The service stops processing that email and continues with other arrivals.

### Another client moves the email out of the inbox during evaluation

Leave the email in the folder the other client chose and skip this arrival's outstanding actions.

### Sorting errors

Log the error for the operator, mark the email as failed, and continue with other arrivals. See [sorting diagnostics](../4_technical-tweaks/operational-diagnostics.md).

#### The AI cannot answer a required question

Skip all actions for the email without retrying the failed request.

#### An action fails

Keep earlier successful changes and skip the remaining actions.
