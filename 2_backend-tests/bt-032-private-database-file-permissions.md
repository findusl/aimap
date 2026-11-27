# BT 032 — Open the application database with owner-only access

**Requirements** — [Backend storage](../4_technical-tweaks/backend.md#storage).

**Starting state** — Start with a disposable empty directory on Unix. Allow the process umask to grant group and other access by default.

1. Start AIMAP with a new SQLite file in that directory. Verify it serves the empty saved connection list and the actual database file has mode `0600`.
2. Stop AIMAP and give the file mode `0644`. Restart AIMAP with the same location. Verify the list is available and the file again has mode `0600`.
