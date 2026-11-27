# BT 022 — Resume an opted-in rule run after failing to record a settled result

**Requirements** — [UC 200 — Apply to existing inbox mail on save](../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save).

**Starting state** — An active connection with no rules has already processed two identified unread inbox invoices. The [AI decision fixture](../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) will answer yes for both invoices, except that it holds the first decision for the older invoice.

1. Save a new rule asking for invoice approval and marking positive matches read. Opt in to running the rule against previously processed inbox mail. Verify the save and that its first decision for the older invoice has reached the provider.
2. Reject the storage write recording completion of the older invoice's run. Release the held decision with a no answer. Verify the rejection occurred, then remove the fault.
3. Deliver a fresh invoice with a positive answer ready. Verify the rule marks it read. Verify the other existing invoice becomes read. The older invoice remains unread, and the decision fixture received only one request about it.
