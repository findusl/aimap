# BT 033 — Leave an evaluated replay pending when Stop precedes the claim

**Requirements** — [Starting saved-rule actions after cancellation](../4_technical-tweaks/backend.md#starting-saved-rule-actions-after-cancellation).

Also verify that a stop already recorded by the worker prevents the SQLite claim even before the replay's cancellation notification arrives. The replay candidate remains available.

**Starting state** — A previously processed invoice in the connection's inbox has a durable opted-in replay candidate. Its evaluation is complete and there is a matching read action still to claim.

1. Signal Stop before claiming the actions. Verify that the claim is cancelled and the same candidate is still available. Repeat with a closed cancellation channel.
2. Supply a live cancellation channel with no Stop pending. Verify the claim succeeds and the candidate is no longer pending.
