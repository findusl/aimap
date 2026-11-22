# IMAP fixtures

Each ID names a reusable IMAP server configuration. Two servers at different addresses can use the same fixture. Each can be **online** or **offline**. Unless the case or starting state says otherwise, the server is online.

Each fixture supplies settings that pass the connection editor's [input validation](../1_features/uc-100-add-imap-server.md#business-rules). When online, it accepts its configured credentials, rejects incorrect credentials, and provides access to its own mailbox after login. Separate instances can use different credentials. Taking a fixture offline and bringing it back preserves its address, settings, and mailbox. Tests can observe connection attempts while it is online.

When entering a display name in AIMAP, use the fixture ID unless the case supplies a name. Append a number when several connections use the same fixture ID.

## IMAP_PUSH

New inbox messages can trigger notifications to AIMAP. Tests can place identified messages in a chosen folder before a connection starts or while its IMAP endpoint is offline, and deliver mail while AIMAP is connected. The fixture reports a message's folder and read status without altering either. It can distinguish a connection attempt from an authenticated session and report when AIMAP disconnects.

The fixture provides the folders named in a case for its mailbox. As another mail client, it can set or clear a message's read flag, move the message, or delete it. For failure cases it can reject a specified move or flag change for one identified message, report the rejection, and restore normal service.

The fixture can make a prepared batch of messages visible in an inbox together. It can also report the stored size of an identified message in bytes, including headers and body.

## IMAP_NO_PUSH

The server lacks support for new-mail notifications.
