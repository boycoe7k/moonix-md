# MOONIX MD — Group & Owner Command Update

## Group commands
- `.acceptall` — approves all pending join requests (group admin/bot admin required).
- `.rejectedall` — rejects all pending join requests (group admin/bot admin required).
- `.theme <colour|bubble palette|off>` — shared chat theme alias.
- `.wallpaper` — reply to an image or provide an image URL to set the shared wallpaper.
- `.vanish [off|24h|7d|90d]` / `.disappear [...]` — configure supported group disappearing-message duration.
- `.afterread` — explains the WhatsApp limitation. WhatsApp does not expose silent after-read deletion; deleting for everyone leaves its deleted-message notice.
- `.kickall` — presents Confirm/Cancel buttons; confirmation rechecks admin rights and current eligible members. `.kill` still stops an active run.
- `.pair` — pairs two eligible group members for a random, non-romantic group game.
- `.pairlimit <1-100>` — owner-only per-group selection cap; changing it resets the group pair counters.

Existing `.accept`, `.reject`, `.pending`, `.wtheme`, and `.btheme` remain available.

## Added owner utilities
`.uptime`, `.botstats`, `.listgroups`, `.groupcount`, `.usercount`, `.sessioninfo`, `.setname`, `.setstatus`, `.leavegroup`, `.announce`.

All added owner utilities check the bot owner identity. Existing commands and features are retained.
