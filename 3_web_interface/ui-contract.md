# Browser UI contract

When implementing a [browser test case](../2_end-to-end-tests/AGENTS.md), add an interface detail here when the test needs it to identify a control, perform an action, or observe the result.

## Shared conventions

- Controls support keyboard operation and have accessible names, including icon-only controls. Form fields have visible labels.
- A control’s full text fits inside it and may wrap. Exact wording matters where the specification requires it.

## Connections

- Each saved connection has a start/stop toggle in the overview. [UC 150](../1_features/uc-150-start-or-stop-imap-connection.md)
- The connection editor has separate **Test connection** and **Save** buttons. Browser Back leaves an unsaved connection draft. [UC 100](../1_features/uc-100-add-imap-server.md) · [UC 140](../1_features/uc-140-test-imap-connection.md)

## Filtering rules

Both **Add rule** and **Edit rule** offer the **Apply to previously processed mail still in the inbox** checkbox. [UC 200](../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save)
