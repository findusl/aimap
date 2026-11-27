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

## Timing

Sorting starts immediately when a new email arrives in the inbox.

## Alternative flows

### No rule matches

Record the email as processed.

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
