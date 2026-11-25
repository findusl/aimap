# Backend

Write the AIMAP backend in Rust.

## Storage

Use SQLite for persistent application data.

The single-operator deployment relies on local operating-system file permissions and deployment disk encryption to protect stored IMAP passwords. Create the SQLite database with owner-only file permissions. The operator must place the database, its SQLite sidecar files, and its backups on encrypted storage accessible only to the service account. Keep passwords and raw authentication material out of HTTP responses and logs.

## Filtering rules

Use Rust’s default `Regex::new` configuration to check draft patterns, validate saves and compile saved text conditions for matching. This dialect supports inline flags and rejects look-around and backreferences. [Rust `regex` syntax](https://docs.rs/regex/1/regex/#syntax)

## Rust style

The [rustfmt configuration](../.rustfmt.toml) and [Cargo lint defaults](../.cargo/config.toml) apply throughout the repository. Clippy warns when a function exceeds the [configured length threshold](../clippy.toml).
