# Moonix MD 🤖

Multi-session WhatsApp bot built with Node.js, Express and Baileys.

## Multi-session architecture

Session slots are allocated dynamically, with **no fixed software cap by default**. Each account has separate authentication state, data, and connection handling. The optional owner command `.pairlimit <number>` can set a finite cap; `.pairlimit unlimited` removes it. The number of sessions a VPS can run depends on available RAM, CPU, network capacity, and WhatsApp connection stability.

Open the deployment URL to use the built-in pairing site:

1. Enter the WhatsApp number with country code.
2. Leave the slot blank for automatic assignment, or enter a specific positive slot number.
3. Generate the pairing code.
4. In WhatsApp, open **Linked devices → Link a device → Link with phone number**.
5. Enter the code.

The pairing site also shows live connection state and QR codes when available.

## Render Free note

Render's Free web service has 512 MB RAM and 0.1 CPU. Free services can spin down after 15 minutes without inbound traffic, and their filesystem is ephemeral. That means local WhatsApp auth files can be lost after a restart, redeploy, or spin-down. For durable sessions, use external persistence or a paid Render persistent disk and set `SESSION_ROOT` to its mount path.

## Environment variables

- `OWNER_NUMBER` — owner number, digits only with country code.
- `DASHBOARD_TOKEN` — secret for protected admin endpoints.
- Menu branding is fixed as **MOONIX MD**, by **Boycoe x Prime**.
- `PREFIX` — command prefix.
- `SESSION_ROOT` — root directory for session folders.
- `DATA_DIR` — where per-chat databases, saved stickers and boost jobs are stored (default `./data`, `/tmp/moonix-data` on Render).
- `UNSPLASH_KEY`, `IMGBB_API_KEY`, `REMOVEBG_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY` — optional API keys.
- `NEXA_VDL_API_KEY` — now only used by the temp-numbers and image/video editor services (downloads no longer use any API).
- Downloader: `MAX_FILE_SIZE_MB`, `DL_CONCURRENCY`, `YTDLP_PATH`, `FFMPEG_PATH`, `YTDLP_COOKIES`, `YTDLP_PROXY` — see `.env.example`.

Never commit real secrets.

## Security / stability changes

- Pairing endpoint is rate-limited.
- Admin session endpoints require `DASHBOARD_TOKEN`.
- The old public destructive `/reset` endpoint is removed.
- Owner number is no longer hardcoded.
- Each session reconnects independently with exponential backoff.
- Memory-heavy message storage is capped per session.
- Baileys is pinned to the 6.7.x line instead of automatically jumping to the v7 RC line.

## Project layout

```
index.js              session engine, message pipeline (status / delete / view-once / commands)
commands/<category>.js  one file per menu category (download, group, game, owner, fun, tools, media, ...)
commands/index.js     loads every category file and dispatches commands + button taps
lib/downloader.js     LOCAL yt-dlp downloader (the old video-download-api, now inside the bot)
lib/api.js            every external API call used by commands (AI, editor, numbers, Pinterest, Play Store, ...)
lib/db.js             per-chat JSON databases: settings / groups / users
lib/antidelete.js     anti-delete engine      lib/viewonce.js   .vv + autovv
lib/ghost.js          ghost status            lib/boost.js      channel/group boost
src/antiban.js        send queue + cooldowns  src/forward.js    channel-forward header (.menu only)
```

## Per-chat settings

`welcome`, `goodbye`, `autoreact`, `antibadword`, `antilink`, `antidelete`, `autovv` are stored **per chat** (group or DM).
Turning one on in Group A does not affect Group B. `autostatus`, `anticall` and `ghoststatus` are bot-wide.
Changing settings needs a group admin (or the owner); `antidelete` and `autovv` forward other people's content to the owner, so they are owner-only.

- `.antidelete on` re-sends deleted messages in the same chat; `.antidelete dm` sends them to the owner's DM.
- `.autovv on` silently saves view-once photos/videos/voice notes from that chat to the owner's DM (without opening them).

## Downloads

`.yt .play .song .video .tt .ig .reel .fb .dl` run `yt-dlp` on the bot's own host — no external API.
yt-dlp is auto-downloaded to `./bin` on first use if it isn't installed; ffmpeg comes from `ffmpeg-static`.
For the most reliable setup use the included `Dockerfile` (yt-dlp + ffmpeg preinstalled). If YouTube answers "not a bot",
set `YTDLP_COOKIES` or `YTDLP_PROXY`. To support more sites yt-dlp knows (Twitter/X, CapCut, ...), add their hosts to `PLATFORMS` in `lib/downloader.js`.

## Menus

- `.menu` / `.help` — main menu: banner, bot stats and a **Select Menu Category** list (plus Join Channel and Owner buttons). This is the only message that looks forwarded from the channel.
- `.toolsmenu .dlmenu .searchmenu .aimenu .mediamenu .groupmenu .channelmenu .gamemenu .ownermenu` — each category's own menu.
- `.menu2` / `.allmenu` — every command at once. All menus are generated from the registered commands, so a new command shows up automatically.
- `.menu3` — branded Native Flow menu with the custom MOONIX MD banner.
- `.menu4` — MNI (Moonix Native Interface), the modular interactive category hub.

## Themes and games

- `.theme <colour|off>` sets or clears the shared chat background; `.bubblecolor <name>` sets a shared bubble palette; `.wallpaper` applies a replied-to image or image URL as the chat wallpaper; `.themecheck` reports Baileys compatibility and, in groups, whether the bot is an admin. WhatsApp group permissions still apply.
- `.game` opens the browser arcade catalogue, and `.game <name>` opens a specific game. There are 23 games total, including Snake, Tic Tac Toe and Memory Match plus 20 new mobile-friendly HTML mini-games. The game pages are served from `/games/`.

## Plugins included

`.gcstatus` (group status: lists, many groups, colours, audience) · `.channelstatus` + `.newsletter` · `.chinfo` · `.chfollow` · `.chunfollow` · `.chposts` · `.chreact` · `.pending .accept .reject` (join requests) · `.meta` ·
`.theme .bubblecolor .wallpaper .themecheck` (shared chat themes — compatibility patch may restart the bot once on first use) · `.tostickervid` (sound stickers, needs ffmpeg) ·
`.ssstik` (TikTok via ssstik.io) · sports: `.flive .fupcoming .ffinished .fleagues .fstand .fnews .fmatchdetails .fmatchscore` (+ `.b*` for basketball, `.sports`; need `APIMOVIE_KEY`) and keyless `.snlive .snleagues .snnews .snfetch`.

Send `.menu` in WhatsApp for the full list. To add a command, add it to the matching file in `commands/`.


## Channel commands (v2.1.0)

- `.chinfo <channel link|code|JID>` — show channel details.
- `.chfollow <channel link|code|JID>` — follow a channel using the connected account.
- `.chunfollow <channel link|code|JID>` — unfollow a channel using the connected account.
- `.chposts <channel link|code|JID> [1-10]` — display recent channel posts.
- `.chreact <channel link|code|JID> [emoji]` — react to the latest channel post (defaults to ❤️).

## MOONIX MD v2.2.0

This release distributes the v2.2.0 command additions across the existing
Downloads, Group, Tools, AI, Search, Fun, Games, Owner, Settings, and Channel
categories. No standalone v2.2.0 category or `.v22menu` command is created.
Open the existing category menus (for example `.dlmenu`, `.groupmenu`,
`.toolsmenu`, `.aimenu`, `.searchmenu`, `.gamemenu`, `.ownermenu`, and
`.channelmenu`) to browse the commands. Existing commands take priority if a
name already exists in the project.


### v2.2.0 hotfix — view-once and private chats
- `.vv` now attempts media refresh using the original wrapped WhatsApp message before falling back to a synthetic media message.
- View-once downloads use the refreshed media node directly and retain Baileys' re-upload fallback.
- Message normalization now unwraps `deviceSentMessage` and `editedMessage` containers, improving command parsing for messages delivered from linked devices/private chats.
- If WhatsApp cannot provide a fresh media path, `.vv` now returns a clearer expiry/device-availability explanation.
