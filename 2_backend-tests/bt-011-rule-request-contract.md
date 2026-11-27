# BT 011 — Rule requests validate drafts and preserve the saved order

[OpenAPI rule operations](../3_openapi/openapi.yaml#L142) · [UC 200](../1_features/uc-200-create-filtering-rule.md) · [UC 220](../1_features/uc-220-edit-filtering-rule.md) · [UC 240](../1_features/uc-240-reorder-filtering-rules.md)

Start with a saved, stopped connection and no rules.

1. Verify the rules endpoint returns HTTP 200 and an empty list. Save a move-only rule, a mark-as-read rule with two distinct multiple-choice answers, and a third rule. Verify HTTP 201 for each save. Read back their IDs and one-based positions in order. Verify that the move-only rule omits `markAsRead` in the save result and the list and that the mark-as-read rule emits `true`.
2. Try to create and edit a multiple-choice rule with one answer, two identical answers, or an answer containing only spaces. Each request returns HTTP 422 with an issue pointing at the options array and leaves the saved rules unchanged.
3. Try to add an undeclared request member separately to the save envelope, rule definition, condition and actions. Include a field name containing `/` and `~` and check its escaped JSON Pointer. Each request returns HTTP 422 and leaves the saved rules unchanged.
4. Try a fractional position on rule creation or edit and on an absolute move of the last rule. Also try moving that rule to positions zero and one beyond the end of the list. Each returns HTTP 422 with the issue pointing at the submitted position and leaves the saved order unchanged.
5. Move the third rule directly to position 1. Verify HTTP 204 and read back the third, first and second rule in that order, at consecutive positions. Delete the saved connection and verify that its rules endpoint responds with HTTP 404.

[Executable test](../5_backend/tests/test_http_drafts.py)
