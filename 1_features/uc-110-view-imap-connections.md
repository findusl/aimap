# UC 110 — View saved IMAP connections

The user wants to see which IMAP connections they have saved.

## Main flow

1. The user asks to view their saved connections.
2. The system lists the connections.

From the overview, the user can [start or stop a saved connection (UC 150)](uc-150-start-or-stop-imap-connection.md), [view its action history (UC 160)](uc-160-view-connection-action-history.md), or [preview its sorting (UC 170)](uc-170-preview-connection-sorting.md).

## Business rules

For each saved connection, show its display name, server address, and [connection status](uc-150-start-or-stop-imap-connection.md).

## Alternative flows

### The user has no saved connections

The system indicates that the user has no saved connections.
