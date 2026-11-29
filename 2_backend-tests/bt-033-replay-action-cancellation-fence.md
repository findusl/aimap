# BT 033 — Leave an evaluated replay pending when Stop precedes the claim

**Requirements** — [Starting saved-rule actions after cancellation](../4_technical-tweaks/backend.md#starting-saved-rule-actions-after-cancellation).

Also verify that a stop already recorded by the worker prevents the SQLite claim even before the replay's cancellation notification arrives. The replay candidate remains available.

[UC 160](../1_features/uc-160-view-connection-action-history.md#business-rules) also requires a visible outcome for the collected action. With the cancellation notification still pending, let the replay finish evaluating a matching invoice after the worker has recorded the stop. Verify it leaves the candidate available, sends no write command to the mailbox, and records **Mark as read** as **Skipped** with the Stop explanation.

Repeat with mail that finishes evaluation without matching the rule. Once that evaluation settles, the replay has no action to claim. Verify the candidate is retired and the history has no entry for it, so it has no work to repeat at the next start. [UC 200](../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save)

**Starting state** — A previously processed invoice in the connection's inbox has a durable opted-in replay candidate. Its evaluation is complete and there is a matching read action still to claim.

1. Signal Stop before claiming the actions. Verify that the claim is cancelled and the same candidate is still available. Repeat with a closed cancellation channel.
2. Supply a live cancellation channel with no Stop pending. Verify the claim succeeds and the candidate is no longer pending.
