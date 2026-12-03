# Moonix MD — Baileys v7 migration

- Baileys dependency is pinned to the official WhiskeySockets package release `7.0.0-rc14`.
- Baileys v7 is ESM-only. Moonix's existing command modules are CommonJS, so `lib/baileys-bridge.js` dynamically imports Baileys and exposes the APIs used by the existing modules.
- The bridge is initialized before each WhatsApp session starts.
- Replaced the direct protobuf `Message.fromObject()` call in `lib/channelstatus.js` with `Message.create()`, as required by the v7 protobuf API.
- Existing session folders are retained. Baileys v7 documents automatic migration of existing Signal sessions to LID format; back up the `sessions/` directory before deploying.

## Deploy

1. Replace the deployed project with this ZIP.
2. Keep the existing environment variables and persistent `sessions/` and `data/` storage.
3. Run `npm install` to install the pinned Baileys v7 release.
4. Start the bot normally.

## Validation status

All 44 JavaScript files passed `node --check`. This is a static syntax check only. A full dependency install, WhatsApp pairing/reconnect test, and live group/status tests have not been performed in this environment. The pinned upstream v7 release is `7.0.0-rc14` (release candidate), not a final stable `7.0.0` release.
