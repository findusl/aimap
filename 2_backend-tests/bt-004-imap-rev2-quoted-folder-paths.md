# BT 004 — Discover IMAP4rev2 folders with quoted UTF-8 paths

**Requirement** — [UC 200 — Move to folder](../1_features/uc-200-create-filtering-rule.md#actions) and [the IMAP4rev2 LIST and quoted-string grammar](https://www.rfc-editor.org/rfc/rfc9051.html#section-9).

## Starting state

An IMAP4rev2 server allows the service to list this account's folders. The mailbox hierarchy uses `/` as its delimiter.

## Case

1. Request the account's selectable folders. The server sends an ASCII folder, a non-ASCII folder as a quoted UTF-8 string, and another non-ASCII folder as a literal. The quoted path contains a literal ampersand followed by a hyphen, an escaped quotation mark, and an escaped backslash. The server also lists a nonselectable parent.
2. Verify the result contains every selectable folder's full path with the original characters and separators. The nonselectable parent is absent.
3. Start a fresh session and request the folders when the server sends malformed UTF-8 in a quoted path. Verify the lookup reports a protocol failure.
