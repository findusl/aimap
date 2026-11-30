# Browser UI contract

When implementing a [browser test case](../2_end-to-end-tests/AGENTS.md), add an interface detail here when the test needs it to identify a control, perform an action, or observe the result.

## Shared conventions

- Controls support keyboard operation and have accessible names, including icon-only controls. Form fields have visible labels.
- A control’s full text fits inside it and may wrap. Exact wording matters where the specification requires it.
- At phone widths, lists and forms fit the viewport without horizontal scrolling. Long connection names, subjects and folder paths wrap within their item.
- The AIMAP wordmark links to Connections from every view.

## Connections

- The application entry opens the **Connections** region. It offers the **Add connection** button. Saved connections appear as items in a list named **Saved connections**. When empty, the overview shows a visible message that there are no saved connections. The message uses `data-testid="empty-connections"` to distinguish it from other notices. [UC 110](../1_features/uc-110-view-imap-connections.md)
- **Add connection** and **Edit connection** each open a form named for the action. Both forms label their inputs **Display name**, **Server address**, **Port**, **Connection security**, **Use login**, **Username**, and **Password**. The security select offers **Implicit TLS**, **STARTTLS**, and **Unencrypted**. **Use login** is a checkbox. [UC 100](../1_features/uc-100-add-imap-server.md#business-rules) · [UC 130](../1_features/uc-130-edit-imap-connection.md)
- The editor shows a validation alert for each field that needs correction. Its accessible name is the field label followed by **error** (for example, **Port error**). The alert identifies the input problem and clears when the value is corrected. Unavailable **Save** and **Test connection** buttons remain visible and are disabled. [UC 100](../1_features/uc-100-add-imap-server.md#input-validation-fails)
- The [saved connection controls and feedback](connection-lifecycle.md) describe how to operate a connection in the overview.
- The connection editor has separate **Test connection** and **Save** buttons. Browser Back leaves an unsaved connection draft. [UC 100](../1_features/uc-100-add-imap-server.md) · [UC 140](../1_features/uc-140-test-imap-connection.md)

## Filtering rules

The [rule list and editor](filtering-rules.md) describe how to configure conditions, actions and rule order.

Both **Add rule** and **Edit rule** offer the **Apply to previously processed mail still in the inbox** checkbox. [UC 200](../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save)
