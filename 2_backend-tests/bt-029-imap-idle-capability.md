# BT 029 — Use IDLE only when the peer provides it and renew it after scanning

**Requirement** — [Incoming mail notifications](../4_technical-tweaks/incoming-mail-notifications.md).

1. Connect to a rev1 peer that advertises UIDPLUS and an unrelated extension but omits IDLE. It can select INBOX and refuse IDLE if asked. Verify that the notification session reports unavailable notification support and issues no command after CAPABILITY.
2. In separate sessions connect to a rev1 peer advertising IDLE and a rev2-only peer offering IDLE as a base command. Verify that each session enters INBOX IDLE after a continuation. Scan the inbox and verify the old command ends, the UID scan succeeds and the peer acknowledges the next IDLE.
