# Connections

## Overview

The application opens on **Connections**. An **Add connection** link opens the [connection editor](#connection-editor). If the list is empty, the view says so and still offers the add link.

| Component for each saved connection | Purpose |
| --- | --- |
| Connection details | Show the display name, server address, and current status as text. [UC 110](../1_features/uc-110-view-imap-connections.md) |
| Start/stop toggle | Turn the connection on or off. After a failed start, show the toggle off and available for retry. Show the reason with the connection when known. During automatic reconnection, keep the toggle on so the user can stop retries, and show that the service is reconnecting. [UC 150](../1_features/uc-150-start-or-stop-imap-connection.md) |
| Edit link | Open the editor with this connection’s settings. [UC 130](../1_features/uc-130-edit-imap-connection.md) |
| Filtering rules link | Open the [rules for this connection](filtering-rules.md). |
| Delete button | Open a confirmation dialog showing the connection’s display name and server address. The user can confirm or cancel. [UC 120](../1_features/uc-120-delete-imap-connection.md) |

## Connection editor

The heading is **Add connection** or **Edit connection**. Use the input requirements and defaults from [UC 100](../1_features/uc-100-add-imap-server.md#business-rules). These labels identify the editor controls.

| Label | Control |
| --- | --- |
| **Display name**, **Server address** | Text inputs |
| **Port** | Numeric input |
| **Connection security** | Single choice among **Implicit TLS**, **STARTTLS**, and **Unencrypted** |
| **Use login** | Checkbox. When checked, show **Username** and **Password** inputs. |
| **Password** | Masked input. When editing a saved password, show **Password saved** and leave the replacement input empty. |

**Test connection** and **Save** are separate buttons. Update their availability as the user edits according to the [input rules in UC 100](../1_features/uc-100-add-imap-server.md#business-rules). Show the test result inside the editor, using the failure message from [UC 140](../1_features/uc-140-test-imap-connection.md#the-test-fails) when applicable. After a test failure the entered values are still available.

From **Add connection**, the browser’s **Back** button returns the user to **Connections**. [UC 100 — Leave before saving](../1_features/uc-100-add-imap-server.md#leave-before-saving)

On successful save, return to **Connections**, show confirmation, and display the saved item. For a new connection, its status reflects the automatic start specified in [UC 100](../1_features/uc-100-add-imap-server.md#main-flow). A failed start is visible on the saved item.
