CREATE TABLE connections (
    id TEXT PRIMARY KEY CHECK (length(id) > 0),
    display_name TEXT NOT NULL CHECK (length(display_name) > 0),
    server_address TEXT NOT NULL CHECK (length(server_address) > 0),
    port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
    security TEXT NOT NULL CHECK (security IN ('implicitTls', 'startTls', 'unencrypted')),
    username TEXT,
    password TEXT,
    CHECK (
        (username IS NULL AND password IS NULL)
        OR (username IS NOT NULL AND password IS NOT NULL AND length(username) > 0 AND length(password) > 0)
    )
) STRICT;
