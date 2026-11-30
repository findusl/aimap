# Filtering rules

## Rule list

The **Filtering rules** region identifies the connection by display name, using `data-testid="connection-name"` on the visible name. Saved rules appear as items in a **Saved rules** list in evaluation order. Each item shows the title and offers **Edit rule**, **Delete rule**, **Move up** and **Move down** buttons. The region also offers **Add rule**. The [connection feedback contract](connection-lifecycle.md) identifies the empty-list notice. [UC 210](../1_features/uc-210-view-filtering-rules.md) · [UC 240](../1_features/uc-240-reorder-filtering-rules.md)

Each item shows its one-based evaluation position and whether to **Continue after match** or **Stop after match**. It summarizes every configured action as **Move to** followed by the full destination path or **Mark as read**. On wider screens, the items align by order, rule, actions, and controls. On narrow screens, the details and controls stack within the same item. The reorder arrows retain the accessible names **Move up** and **Move down**.

Deletion opens a dialog showing the selected title with **Delete** and **Cancel** buttons. Both the saved item and the dialog use `data-testid="rule-title"` on the visible title. After adding, editing or deleting, the list shows a confirmation with the respective test identifier `rule-added`, `rule-updated` or `rule-deleted`. [UC 200](../1_features/uc-200-create-filtering-rule.md) · [UC 220](../1_features/uc-220-edit-filtering-rule.md) · [UC 230](../1_features/uc-230-delete-filtering-rule.md)

## Rule editor

**Add rule** opens a **Rule editor** form with no conditions. **Edit rule** opens it with the current settings. It has a **Title** field, an editable numeric **Position** field for the one-based position, a **Continue after match** checkbox and a **Save** button. Browser Back returns to the rule list. [UC 200](../1_features/uc-200-create-filtering-rule.md) · [UC 220](../1_features/uc-220-edit-filtering-rule.md)

- **Match conditions** selects **All** or **Any** for the outer group. **Add condition** appends a condition. Each condition has a group named for its position, e.g. **Condition 2** or **Condition 2.1** for its first child. Its **Condition type** select and **Negate condition** checkbox include the position in their accessible names, such as **Condition type 2.1**. The select offers **Text**, **True or false**, **Multiple choice**, **All** or **Any**. A group condition offers **Add condition to** followed by its position. Each condition offers **Remove condition**.
- For text conditions, **Field** selects **Sender name**, **Sender address** or **Subject**. **Comparison** selects **Contains**, **Starts with**, **Ends with** or **Matches regex**. **Value** accepts the comparison text.
- AI conditions have a **Question** input and a **Minimum confidence (%)** input that starts empty for each new condition. Multiple-choice conditions also have an **Answer options** text area (one option per line) and an **Option to check** select. The **No option selected** choice leaves the option to check unset.
- Action checkboxes are labeled **Move to folder** and **Mark as read**. With the move action selected, typing into **Destination folder** offers matching paths as selectable options with their full paths. The input shows the selected path when a saved rule is reopened.
- A visible validation alert is named for the affected field followed by **error** (for example, **Title error**). A missing set of conditions or actions uses **Conditions error** or **Actions error**. The alert describes the correction. The **Save** button stays visible and disabled while there is an error.
- With **Matches regex** selected, the editor checks the current **Value** against the rule matcher as the user edits. **Save** stays disabled from the change until the current pattern passes. An invalid pattern produces a **Value error** alert. While a check is pending the editor shows a status notice. If the check cannot be completed, the editor shows an alert and a **Retry regex validation** button. Other fields remain editable during a check and after a check failure.

When a save is waiting for this connection’s inbox catch-up, a visible notice with test identifier `rule-save-queued` identifies the pending save. The usual save confirmation appears after the rule is saved. [UC 150](../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox)

If the inbox check fails for an opted-in save, the editor shows an alert named **Rule save error** explaining the failure. It keeps the draft and opt-in selected, with **Save** available to retry. [UC 200](../1_features/uc-200-create-filtering-rule.md#the-service-cannot-check-the-inbox-for-an-opted-in-save)

The [shared UI contract](ui-contract.md#filtering-rules) names the checkbox for applying a rule to existing inbox mail.
