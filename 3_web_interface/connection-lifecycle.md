# Saved connections

Each item in **Saved connections** shows its display name, server address, and connection status. It contains a switch for starting or stopping the connection, [dry-run controls](#dry-run), **Edit** and **Delete** buttons, and links for **Filtering rules** and **Action history**. The status is **Connected**, **Not connected**, or **Reconnecting**. On a failed start the item shows the reason when known. [UC 110](../1_features/uc-110-view-imap-connections.md) · [UC 150](../1_features/uc-150-start-or-stop-imap-connection.md)

Within each item, the test identifiers `connection-name`, `connection-address` and `connection-status` mark the respective visible values. A value may appear inline with labels or other text. The deletion dialog uses the same name and address identifiers for the chosen connection.

**Edit** opens the connection editor with its saved settings. The password field stays empty and a visible notice identifies an existing stored password. [UC 130](../1_features/uc-130-edit-imap-connection.md)

**Delete** opens a dialog identifying the chosen connection by display name and address. Its **Delete** and **Cancel** buttons confirm or dismiss the request. [UC 120](../1_features/uc-120-delete-imap-connection.md)

**Filtering rules** opens a region named **Filtering rules** for the selected connection. The region shows an empty-state notice when the connection has no rules. [UC 210](../1_features/uc-210-view-filtering-rules.md)

## Dry run

Each saved connection item has a **Dry run** switch that shows the saved mode. The adjacent **Reprocess** button is disabled when the switch is off. The item shows a status notice when a reprocessing request is accepted and explains when a switch change or request fails. [UC 170](../1_features/uc-170-preview-connection-sorting.md)

## Action history

The **Action history** link opens a region named **Action history** for the selected connection. The region shows its display name with the `connection-name` test identifier. [UC 160](../1_features/uc-160-view-connection-action-history.md)

A populated history shows a list named **Recorded actions** in display order. Each list item shows the message subject and sender address when available, the rule title, the action as **Mark as read** or **Move to** followed by the full folder path, and one of the outcome labels from UC 160. The visible outcome time uses a `time` element whose `datetime` gives the recorded instant with its UTC offset. When a reason is present, show it in the same item with the `action-reason` test identifier. This includes the concurrent mailbox change advisory on an **Already done** move. Once an empty history has loaded, it shows a visible explanation with the `no-recorded-actions` test identifier.

Entries recorded in a preview show **Dry run** alongside their outcome, including **Would perform** for actions that were ready to apply.

## Feedback

The following test identifiers distinguish visible feedback with flexible wording. Each notice describes the indicated result. Opening an editor or deletion dialog clears feedback from the preceding save or deletion. A new connection test replaces the previous result.

The connection editor shows the current test result in a status region. A TLS verification failure identifies that the test could not establish a trusted TLS connection. [UC 140](../1_features/uc-140-test-imap-connection.md#the-test-fails)

| Location | Result | Test identifier |
| --- | --- | --- |
| Overview | Saving a new connection, saving an edit, or deleting a connection succeeded | `connection-added`, `connection-updated`, `connection-deleted` |
| Connection item | The server lacks new-mail notifications or could not be reached | `start-no-notifications`, `start-unreachable` |
| Overview | An explicit Start attempt finished unsuccessfully | `manual-start-failed` |
| Overview | An explicit Stop attempt finished unsuccessfully, identifying the connection by display name and the Stop action in the status notice | `manual-stop-failed` |
| Editor | A stored password can be reused | `stored-password` |
| Editor | The current test succeeded, found no new-mail notifications, could not authenticate, or could not reach the server | `connection-test-success`, `connection-test-no-notifications`, `connection-test-login-failed`, `connection-test-unreachable` |
| Filtering rules | This connection has no saved rules | `no-saved-rules` |
